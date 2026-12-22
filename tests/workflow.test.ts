import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { Worker } from "node:worker_threads";
import { openHandoffs, matches, type Rechecks, type Request, type Submission } from "../src/handoffs.ts";
import { assertLive, checkVerdict, phaseInput, supportedBbVersion, verdict } from "../src/loop.ts";
import { readHistory, UnknownRun, type History } from "../src/stock.ts";
import { workflowSource } from "../src/workflow.ts";
import { classifyFailure, failedCallTurn } from "../src/worker-settlement.ts";
import { phases, type Phase } from "../src/phases.ts";
import { command, resolveWorkspace } from "../src/host-workspace.ts";
import { approvedPlan } from "../src/host-evidence.ts";
import { recoverySummary } from "../src/recovery-summary.ts";
import { loopCommand } from "../src/cli.ts";

import { fixturePhaseModels, fixturePin, domainEvidence, verifiedEvidence, harness, lifecycleEvents, request, target, workspace } from "./fixtures/workflow-harness.ts";

const clean = { kind: "clean" as const, findings: [], checks: ["full suite"], evidence: "input-hash" };
const done = { ...clean, kind: "done" as const };
const issue = { location: "feature.ts:3", expected: "Handle all inputs", evidence: "Empty input failed" };
const finding = { ...clean, kind: "findings" as const, findings: [issue] };
const blocked = { ...clean, kind: "blocked" as const, evidence: "Owner decision required" };
const scoped = { ...clean, scope: "within-scope" as const, scopeReason: "Keeps the approved proposal and criteria" };
const beyond = { ...clean, scope: "beyond-scope" as const, scopeReason: "Changes a named acceptance criterion" };
const versionRefusals = [
  { label: "older", read: () => "0.51.0", diagnostic: /Detected BB server version "0\.51\.0"; minimum supported stock BB version 0\.52\.0/ },
  { label: "failed", read: () => { throw Error("Stock version endpoint failed"); },
    diagnostic: /Detected BB server version unavailable; minimum supported stock BB version 0\.52\.0/ },
  { label: "blank", read: () => "  ", diagnostic: /Detected BB server version unavailable; minimum supported stock BB version 0\.52\.0/ },
  { label: "missing", read: () => undefined, diagnostic: /Detected BB server version unavailable; minimum supported stock BB version 0\.52\.0/ },
  { label: "non-string", read: () => 51, diagnostic: /Detected BB server version unavailable; minimum supported stock BB version 0\.52\.0/ },
  { label: "prerelease", read: () => "0.52.0-beta.1",
    diagnostic: /Detected BB server version "0\.52\.0-beta\.1"; minimum supported stock BB version 0\.52\.0/ },
];
function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { open, wait };
}

test("BB 0.52.0 and newer releases qualify; older, prerelease and unreadable versions do not", () => {
  for (const version of ["0.52.0", "0.52.7", "0.53.0", "1.0.0", " 0.52.0 "]) assert.equal(supportedBbVersion(version), true, version);
  for (const version of ["0.51.0", "0.51.99", "0.9.0", "0.52.0-beta.1", "0.52", "v0.52.0", "", undefined])
    assert.equal(supportedBbVersion(version), false, String(version));
});

test("the parent report prefers the stock run phase and falls back to the latest call", async (t) => {
  const { api, publish } = harness(t);
  const started = (await api.start("parent", request))!;
  assert.equal(started.stockStatus, "running");
  assert.equal(started.phase, undefined);

  const history = publish(started.handoff, "Review");
  history.run.phase = "Apply";
  assert.equal((await api.status("parent", started.workflowId!))?.phase, "Apply");
  history.run.phase = null;
  assert.equal((await api.status("parent", started.workflowId!))?.phase, "Review");
});

test("stock model rejection leaves start and resume without a new submission", async (t) => {
  const { api, store, publish, stock, bindFixture } = harness(t);
  const validate = stock.validate;
  const unavailable = new Error("Model mismatch for literal workflow selection codex/gpt-6.2-sol/medium");
  const reject = async (script: string) => {
    assert.equal(script, workflowSource);
    throw unavailable;
  };
  stock.validate = reject;
  await assert.rejects(api.start("parent", request), unavailable);
  assert.deepEqual(store.rows(), []);

  stock.validate = validate;
  const started = (await api.start("parent", request))!;
  const history = publish(started.handoff, "Review");
  await api.status("parent", started.handoff);
  history.run.status = history.calls[0].status = "cancelled";
  const bound = store.get(started.handoff);
  stock.validate = reject;
  await assert.rejects(api.resume("parent", bound.id), unavailable);
  assert.deepEqual(store.get(bound.id), bound);
});

test("start resolves mixed-provider skills without a Propose skill", async (t) => {
  const { api, store, hooks, preferences } = harness(t);
  await preferences.savePreferences({ projectId: null, phases: ["Apply"], selection: fixturePin });
  hooks.thread = () => ({ providerId: "claude-code" });
  const names: string[] = [];
  hooks.nativeSkill = ({ checkout, provider, name }) => {
    assert.equal(checkout, workspace.checkout);
    assert.equal(provider, name === "openspec-apply-change" ? "codex" : "claude-code");
    names.push(name);
    return { name, path: "/" + provider + "/" + name, digest: "abc" };
  };
  const started = await api.start("parent", request);
  assert.ok(started?.workflowId);
  assert.deepEqual(names, ["openspec-update-change", "openspec-apply-change", "openspec-verify-change"]);
  const record = store.get(started.handoff);
  assert.equal(record.args.phaseModels?.Verify.provider, "claude-code");
  assert.deepEqual(store.get(started.handoff).args.skills, record.skills);
  assert.equal("Propose" in record.skills, false);
  assert.equal(record.skills.Apply?.path, "/codex/openspec-apply-change");
});

test("owner resume confirms a settled archive intent through status without launching", async (t) => {
  const { api, store, publish, hooks, bindFixture, dispatches, stock } = harness(t);
  const { record } = store.create(target, request);
  const previous = publish(record.id, "Archive");
  bindFixture(record.id);
  previous.run.status = previous.calls[0].status = "cancelled";
  const bound = store.get(record.id);
  const intent = { id: "archive-intent", destination: "/archive/feature" } as NonNullable<typeof bound.intent>;
  store.reserve(bound, intent, 4321, store.rootGeneration(bound));
  hooks.models = () => { throw Error("Archive should not look up its retired model"); };
  hooks.nativeSkill = () => { throw Error("Archive should not resolve phase skills"); };
  stock.validate = async () => { throw Error("Archive recovery should not validate a new run"); };
  hooks.gate = () => { throw Error("Archive recovery should not authorize an invocation"); };
  let observations = 0;
  hooks.observe = ({ intent: observed }) => {
    observations++;
    assert.deepEqual(observed, intent);
    return { kind: "success", intentId: intent.id };
  };
  const resumed = await api.resume(record.owner, record.id);
  assert.equal(resumed?.workflowId, previous.run.id);
  assert.equal(resumed?.disposition, "confirmed-archive");
  const reconciled = store.get(record.id);
  assert.deepEqual(reconciled.intent, intent);
  assert.equal(reconciled.closed, true);
  assert.deepEqual(await api.status(record.owner, record.id), resumed);
  assert.equal(observations, 1);
  assert.equal(dispatches.length, 0);
});

test("confirmed archive and checks remain visible when stock history becomes unavailable", async (t) => {
  const { api, store, publish, stock, bindFixture } = harness(t);
  const { record } = store.create(target, request);
  const history = publish(record.id, "Archive");
  history.run.status = "succeeded";
  const outcome = {
    kind: "success" as const, change: request.change, intentId: "intent", checks: ["verified"],
    active: workspace.changeDir, archive: "/archive/feature", specRoot: "/specs",
    differences: [], lastAction: "authorized", gitStatus: [], observation: "disk",
  };
  store.update(record, (row) => {
    row.closed = true;
    row.workflowId = history.run.id;
    row.outcome = outcome;
  });
  for (const stockStatus of ["succeeded", "unavailable"]) {
    const status = await api.status("parent", record.id);
    assert.equal(status?.disposition, "confirmed-archive");
    assert.equal(status?.inspectionReason, undefined);
    assert.equal(status?.stockStatus, stockStatus);
    assert.deepEqual(status?.outcome, outcome);
    stock.history = async () => { throw Error("History unavailable"); };
  }
});

test("status keeps stock history with its attempt when resume binds a replacement during the read", async (t) => {
  const { api, store, publish, stock, bindFixture } = harness(t);
  const { record } = store.create(target, request);
  const previous = publish(record.id, "Review");
  previous.run.status = "succeeded";
  previous.calls[0].status = "succeeded";
  previous.calls[0].result = done;
  bindFixture(record.id);

  const history = stock.history;
  stock.history = async (id) => {
    stock.history = history;
    assert.equal(id, previous.run.id);
    const resumed = await api.resume(record.owner, record.id);
    assert.ok(resumed?.workflowId);
    const replacement = publish(record.id, "Review");
    replacement.calls[0].childThreadId = "replacement-child";
    const bound = await api.status(record.owner, record.id);
    assert.equal(bound?.workflowId, replacement.run.id);
    assert.equal(bound?.attempt, store.get(resumed.handoff).args.attempt);
    assert.equal(bound?.stockStatus, "running");
    return history(id);
  };

  const delayed = await api.status(record.owner, record.id);
  assert.equal(delayed?.workflowId, previous.run.id);
  assert.equal(delayed?.attempt, record.args.attempt);
  assert.equal(delayed?.stockStatus, "succeeded");
  assert.equal(delayed?.phase, "Review");
  assert.equal(delayed?.child, "child");
  assert.deepEqual(delayed?.stockResult, done);
});

test("exact duplicate start dispatches once and clearance uses the acknowledged run", async (t) => {
  const { api, store, publish, reads, dispatches, hooks } = harness(t);
  const attempts = await Promise.all([api.start("parent", request), api.start("parent", request)]);
  assert.equal(dispatches.length, 1);
  const id = attempts[0]!.handoff;
  assert.equal(attempts[1]!.handoff, id);
  const record = store.get(id);
  const input = {
    handoff: id, attempt: record.args.attempt, phase: "Revise" as const,
    action: "begin" as const, roots: ["/fixture"],
  };
  const h = publish(id, "Revise");
  assert.equal(record.workflowId, h.run.id);
  hooks.intake = () => { throw Error("Revised plan is no longer admissible") };
  assert.equal((await api.start("parent", request))?.workflowId, h.run.id);
  assert.equal(dispatches.length, 1);
  await assert.rejects(api.phase("copied-args", input), /No clearance/);
  assert.ok(!reads.includes("writable"));
  assert.ok(await api.phase("child", input));
  assert.equal(reads.filter(r => r === "writable").length, 1);
  await assert.rejects(api.start("parent", { ...request, store: "other" }), /owning parent/);
  await assert.rejects(api.stop("sibling", id), /owning parent/);
  assert.throws(() => api.answer("parent", id, "old", "old", "proceed"), /Stale/);
  const separate = { ...h, run: { ...h.run, id: "different-stock-run", originThreadId: "sibling" } };
  assert.throws(() => assertLive(store.get(id), separate, "child", "Revise"), /No clearance/);
  assert.ok(!matches(store.get(id), separate.run));
});

test("missing dependency and skill mismatch fail before writes", async (t) => {
  const { api, store, stock, publish } = harness(t);
  stock.validate = async () => {
    throw Error("Workflows unavailable");
  };
  await assert.rejects(api.start("parent", request), /unavailable/);
  assert.equal(store.rows().length, 0);
  stock.validate = async () => ({ valid: true });
  const first = await api.start("parent", request);
  const r = store.get(first!.handoff);
  publish(r.id, "Review");
  await api.status("parent", r.id);
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Review" as const };
  await api.phase("child", { ...scope, action: "begin", roots: ["/fixture"] });
  await assert.rejects(
    api.phase("child", { ...scope, action: "opened" }),
    /no selected skill/,
  );
  assert.ok(!store.get(r.id).clearance?.opened);
  assert.equal(
    receiptRoute(stockPhaseResult(await api.phase("child", {
      ...scope,
      action: "result",
      result: { ...done, kind: "blocked", evidence: "Selected source unreadable" },
    }))).kind,
    "blocked",
  );
});

test("changed handoff and changed reviewed inputs withhold the first writer", async (t) => {
  const { api, store, snapshots, publish, workers } = harness(t);
  const out = await api.start("parent", request);
  const r = store.get(out!.handoff),
    h = publish(r.id, "Review");
  await api.status("parent", r.id);
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Review" as const };
  snapshots.value.plan = "different";
  await assert.rejects(api.phase("child", { ...scope, action: "begin" }), /changed since admission/);
  snapshots.value.plan = "plan";
  await api.phase("child", { ...scope, action: "begin" });
  const accepted = await api.phase("child", { ...scope, action: "result", result: clean });
  h.calls[0] = { ...h.calls[0], status: "succeeded", result: stockPhaseResult(accepted) };
  h.calls.push({
    ...h.calls[0],
    id: "next",
    phase: "Apply",
    status: "running",
    childThreadId: "implementer",
  });
  workers.set("implementer", { callId: "next", runId: h.run.id });
  snapshots.value.full = "changed";
  await assert.rejects(
    api.phase("implementer", { ...scope, phase: "Apply", action: "begin", roots: ["/fixture"] }),
    /Reviewed inputs changed/,
  );
  h.run.status = "cancelled";
  h.calls[1].status = "cancelled";
  const resumed = await api.resume("parent", r.id);
  assert.ok(
    resumed?.workflowId &&
      store.get(resumed.handoff).args.attempt !== r.args.attempt &&
      store.get(resumed.handoff).args.entry === "review",
  );
});

type FixtureVerdict = { kind: string; evidence: string; findings: (typeof issue)[]; checks: string[]; stop?: boolean };
type WorkerOptions = {
  phase: string;
  title: string;
  provider: string;
  model: string;
  reasoningLevel: string;
  schema: { properties: { kind: { enum: string[] } } };
};
const scriptedPhaseModels = Object.fromEntries(phases.map((phase, index) => [phase,
  { provider: "provider-" + index, model: "model-" + index, reasoningLevel: "effort-" + index },
])) as typeof fixturePhaseModels;
async function trace(entry: string, results: (FixtureVerdict | { receipt: string; reason?: string } | Error)[], rechecks?: Partial<Record<keyof Rechecks, true>>, extra: object = {}) {
  const calls: { stage: string; prompt: string; title: string; options: WorkerOptions }[] = [];
  // Execute the exact packaged script against canned stock call responses.
  const execute = Object.getPrototypeOf(async () => {}).constructor(
    "args",
    "agent",
    "phase",
    workflowSource.slice(workflowSource.indexOf("const text =")),
  );
  // A full run relays only Loop's receipt and typed routing fields. Each canned verdict becomes one receipt,
  // and the outcome maps receipts back to the verdicts they stand for.
  const verdicts = new Map<string, unknown>();
  const issued: { receipt: string; kind: string }[] = [];
  const outcome = await execute(
    { entry, change: "return-after-workflow-handoff", workspace, skills: {}, rechecks, phaseModels: scriptedPhaseModels, ...extra },
    (prompt: string, opts: WorkerOptions) => {
      calls.push({ stage: opts.phase, prompt, title: opts.title, options: opts });
      assert.ok(results.length, "Unexpected " + opts.phase);
      const next = results.shift();
      if (next instanceof Error) throw next;
      if (opts.phase === "Archive" || !next || "receipt" in next) return next;
      const { kind, retryable, reroute } = next as { kind: string; retryable?: boolean; reroute?: string };
      const stop = (next as { stop?: boolean }).stop;
      const flags = (retryable ? "t" : "") + (reroute ? "r" : "") + (stop ? "s" : "");
      const relayed = { receipt: "loop-rc-v2:" + kind + ":" + flags + ":" + String(verdicts.size).padStart(64, "0") };
      verdicts.set(relayed.receipt, next);
      issued.push({ ...relayed, kind });
      return relayed;
    },
    () => {},
  );
  const originalOf = (value: object) => verdicts.get((value as { receipt?: string }).receipt ?? "");
  const restore = (value: unknown): unknown => !value || typeof value !== "object" ? value
    : originalOf(value) ?? (Array.isArray(value) ? value.map(restore)
      : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, restore(item)])));
  const receiptOf = (value: unknown) => [...verdicts].reverse().find(([, original]) => original === value)?.[0];
  return { outcome: restore(outcome) as typeof outcome, calls, receiptOf, issued };
}

function assertReviewedPlanDirections(prompt: string) {
  assert.match(prompt, /Preserve every reviewed artifact[^\n]*proposal\.md[^\n]*design\.md[^\n]*spec deltas[^\n]*task wording/);
  assert.match(prompt, /only permitted plan edit[^\n]*existing checkbox complete in tasks\.md[^\n]*\[ \] to \[x\]/);
  assert.match(prompt, /implementation notes, repair details, and test evidence in the phase result/);
  assert.match(prompt, /blocked phase result with the proposed revision and set planRevision to true before editing the plan; Loop routes the request/);
  assert.doesNotMatch(prompt, /for the owner/);
}

function assertToolGuidance(prompt: string) {
  assert.match(prompt, /Prefer available provider-native file-editing tools for authorized writes/);
  assert.match(prompt, /run checks separately in the foreground using direct commands or existing helpers/);
}

function assertTestPreparation(prompt: string) {
  assert.match(prompt, /select and verify the repository-declared runtime.*version child processes resolve.*dependencies are usable in the actual test environment/);
  assert.match(prompt, /focused regression, direct reproduction, or targeted stock case before starting an expensive test matrix/);
}

test("Review reuses current native clearance and independently assesses the full plan", async () => {
  const { calls } = await trace("review", [finding, done, clean, blocked]);
  for (const { prompt } of [calls[0], calls[2]]) {
    assert.match(prompt, /Independently check the entire plan against the applicable canonical requirements and scenarios and for consistency among the proposal, design, spec deltas and tasks/);
    assert.match(prompt, /native assessment from this call's begin clearance for strict validation and isolated native archive, and address any clearance findings/);
    assert.match(prompt, /Run any agreed additional check whose expected result the clearance assessment does not establish/);
    assert.match(prompt, /checks input freshness and repeats its native assessment when recording a non-blocked Review result/);
  }
});

test("the initial Apply assignment protects the reviewed plan", async () => {
  const { calls } = await trace("review", [clean, done, clean, done]);
  const apply = calls.find(({ stage }) => stage === "Apply");
  assert.ok(apply);
  assert.equal(apply.title, "Apply: return-after-workflow-handoff");
  assert.doesNotMatch(apply.prompt, /Reproduce the reported failure/);
  assertReviewedPlanDirections(apply.prompt);
  assertTestPreparation(apply.prompt);
  assertToolGuidance(apply.prompt);
  for (const { stage, prompt } of calls.filter(({ stage }) => stage !== "Apply")) {
    assert.doesNotMatch(prompt, /provider-native file-editing tools/, stage);
  }
});

// Begin supplies assignment evidence once, so a prompt carries instructions and identifiers only.
function assertNoDuplicatedContext(prompt: string) {
  assert.doesNotMatch(prompt, /Prior evidence|Accepted evidence record [{[]|Outstanding findings and repair evidence|Follow the recorded owner answers/);
  const bootstrap = JSON.parse(/^Assignment (.*)$/m.exec(prompt)![1]);
  assert.ok(Object.keys(bootstrap).every(key => ["handoff", "attempt", "change"].includes(key)));
  assert.match(prompt, /Successful begin supplies the pinned workspace/);
}

test("Repair assignments protect the reviewed plan and carry outstanding Verify findings", async () => {
  const allTasksChecked = { ...done, evidence: "All tasks are checked" };
  const direct = await trace("review", [clean, allTasksChecked, finding, done, clean, done]);
  const resumed = await trace("review", [clean, done, clean, done], { Verify: true });

  for (const run of [direct, resumed]) {
    const repairs = run.calls.filter(({ title }) => title === "Repair: return-after-workflow-handoff");
    assert.equal(repairs.length, 1);
    const { stage, prompt } = repairs[0];
    assert.equal(stage, "Apply");
    assertNoDuplicatedContext(prompt);
    assert.match(prompt, /repair outstanding findings even if all tasks are checked/);
    assert.match(prompt, /Reproduce the reported failure.*direct callers.*same rule/);
    assert.match(prompt, /Fix demonstrated related defects together.*normal success paths/);
    assert.match(prompt, /approved scope.*speculative fixes/);
    assertReviewedPlanDirections(prompt);
    assertTestPreparation(prompt);
    assertToolGuidance(prompt);
    assert.equal(run.outcome.kind, "done");
  }
});

test("Verify reports a failed prerequisite and stops before Repair or Archive", async () => {
  const prerequisiteBlock = { ...blocked, evidence: "Pinned Node is unavailable, blocking the focused regression" };
  const { calls, outcome } = await trace("review", [clean, done, prerequisiteBlock]);
  assert.deepEqual(calls.map(({ stage }) => stage), ["Review", "Apply", "Verify"]);
  assert.deepEqual(outcome, prerequisiteBlock);
});

test("stock stops on an accepted Apply or Repair block before dispatching another Verify", async () => {
  const initial = await trace("review", [clean, blocked]);
  assert.deepEqual(initial.calls.map(({ stage }) => stage), ["Review", "Apply"]);
  assert.deepEqual(initial.outcome, { kind: "blocked", applied: blocked });
  const repair = await trace("review", [clean, done, finding, blocked]);
  assert.deepEqual(repair.calls.map(({ stage }) => stage), ["Review", "Apply", "Verify", "Apply"]);
  assert.equal(repair.calls.at(-1)?.title, "Repair: return-after-workflow-handoff");
  assert.deepEqual(repair.outcome, { kind: "blocked", repair: blocked });
});

test("the packaged workflow names assignments by action and uses the frozen phase selections", async () => {
  const normal = await trace("review", [clean, done, clean, done]);
  const existing = await trace("review", [finding, done, clean, done, finding, done, clean, done]);
  const resumed = await trace("review", [clean, done, clean, done], { Verify: true });
  const inspection = await trace("reconcile", [done]);
  assert.deepEqual(normal.calls.map(({ stage, title }) => [stage, title]), [
    ["Review", "Review: return-after-workflow-handoff"],
    ["Apply", "Apply: return-after-workflow-handoff"],
    ["Verify", "Verify: return-after-workflow-handoff"],
    ["Archive", "Archive: return-after-workflow-handoff"],
  ]);
  assert.deepEqual(existing.calls.map(({ stage, title }) => [stage, title]), [
    ["Review", "Review: return-after-workflow-handoff"],
    ["Revise", "Revise: return-after-workflow-handoff"],
    ["Review", "Review: return-after-workflow-handoff"],
    ["Apply", "Apply: return-after-workflow-handoff"],
    ["Verify", "Verify: return-after-workflow-handoff"],
    ["Apply", "Repair: return-after-workflow-handoff"],
    ["Verify", "Verify: return-after-workflow-handoff"],
    ["Archive", "Archive: return-after-workflow-handoff"],
  ]);
  assert.deepEqual(resumed.calls.map(({ stage, title }) => [stage, title]), [
    ["Review", "Review: return-after-workflow-handoff"],
    ["Apply", "Repair: return-after-workflow-handoff"],
    ["Verify", "Verify: return-after-workflow-handoff"],
    ["Archive", "Archive: return-after-workflow-handoff"],
  ]);
  assert.deepEqual(inspection.calls.map(({ stage, title }) => [stage, title]), [
    ["Archive", "Inspect: return-after-workflow-handoff"],
  ]);
  for (const { stage, prompt, options } of [...normal.calls, ...existing.calls, ...resumed.calls, ...inspection.calls]) {
    const { provider, model, reasoningLevel } = options;
    assert.deepEqual({ provider, model, reasoningLevel }, scriptedPhaseModels[stage as Phase]);
    assert.ok(!prompt.includes("phaseModels"));
    assert.match(prompt, /your working folder, which is the pinned checkout, and every additional writable folder you were given, such as a registered store's folder, as roots\. Pass unrestricted: true only when your permission policy has no folder limit\./);
  }
});
test("only Archive follows nextAction and submits its observation directly to stock", async () => {
  const waiting = { kind: "awaiting-writer-settlement", evidence: "Waiting", checks: [], findings: [] };
  const { calls, outcome } = await trace("review", [finding, done, clean, done, clean, waiting]);
  for (const { stage, prompt, options } of calls) {
    const assignment = JSON.parse(prompt.match(/^Assignment (.+)$/m)![1]);
    if (stage === "Archive") {
      assert.deepEqual(options.schema.properties.kind.enum, [waiting.kind, "blocked"]);
      assert.match(prompt, /single nextAction/);
      assert.match(prompt, /run-helper.*nextAction.handoff and nextAction.attempt/);
      assert.match(prompt, /directly for observe, call openspec_loop_phase observe\./);
      assert.match(prompt, /exact available diagnostic and exit code or signal/);
      assert.match(prompt, /without observing or launching the helper again/);
      assert.match(prompt, /Forward the returned workflowResult verbatim as the bb_workflow_result value/);
      assert.doesNotMatch(prompt, /openspec_loop_phase result/);
    } else {
      assert.deepEqual(Object.keys(options.schema.properties), ["receipt"]);
      assert.match(prompt, /openspec_loop_phase result[\s\S]*workflowResult[\s\S]*bb_workflow_result/);
    }
  }
  assert.deepEqual(outcome, waiting);
  assert.equal(verdict.safeParse(waiting).success, false);
  assert.deepEqual((await trace("reconcile", [waiting])).calls[0].options.schema, calls.at(-1)!.options.schema);
});

test("independent rechecks follow partial repairs with all boxes checked", async () => {
  // Notes are informational, so a blank list is not a defect.
  assert.doesNotThrow(() => checkVerdict("Verify", { ...clean, checks: [" "] }));
  assert.doesNotThrow(() => checkVerdict("Verify", { ...clean, checks: [] }));
  assert.throws(() => checkVerdict("Review", { ...clean, findings: [issue] }));
  const other = { ...finding, evidence: "changed-input", findings: [{ ...issue, location: "feature.ts:8" }] };
  const { calls, outcome, issued } = await trace("review", [clean, done, finding, done, other, done, clean, done]);
  assert.deepEqual(
    calls.map((c) => c.stage),
    ["Review", "Apply", "Verify", "Apply", "Verify", "Apply", "Verify", "Archive"],
  );
  // Later calls get the results they follow from begin, not from a prompt copy.
  for (const { prompt } of calls) assertNoDuplicatedContext(prompt);
  assert.equal(calls[6].title, "Verify: return-after-workflow-handoff");
  for (const { prompt } of calls.filter(({ stage }) => stage === "Verify")) {
    assertTestPreparation(prompt);
    assert.match(prompt, /report all actionable failures already established by that check together/);
    assert.match(prompt, /location, reproduction evidence, and expected correction.*Submit promptly once your commands settle/);
    assert.match(prompt, /Do not expand the investigation.*Skip the remaining expensive checks/);
    assert.match(prompt, /unmet test prerequisite.*return blocked and identify the prerequisite and affected checks/);
    assert.match(prompt, /Before returning clean, run all agreed final checks on the final candidate and record their results, even if an earlier worker ran them/);
  }
  assert.equal(outcome.kind, "done");
  assert.equal((await trace("review", [finding, { ...finding, stop: true }])).outcome.kind, "blocked");
  assert.equal((await trace("revise", [done, clean, blocked])).calls[0].stage, "Revise");
});

test("a material plan decision belongs to the current owner, attempt and question", async (t) => {
  const { api, store, publish } = harness(t);
  const out = await api.start("parent", request);
  const r = store.get(out!.handoff);
  const h = publish(r.id, "Review");
  await api.status("parent", r.id);
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Review" as const };
  await api.phase("child", { ...scope, action: "begin" });
  await api.phase("child", {
    ...scope,
    action: "result",
    result: { ...clean, kind: "blocked" },
    decision: {
      question: "Revise the acceptance criterion?",
      evidence: "Requirement conflicts with the approved scope.",
      consequence: "Revise and review.",
      kind: "scope" as const, planRevision: true,
    },
  });
  h.run.status = "succeeded";
  h.calls[0].status = "succeeded";
  const question = store.get(r.id).decision!;
  await assert.rejects(api.resume("parent", r.id), /Answer the pending/);
  assert.throws(() => api.answer("sibling", r.id, r.args.attempt, question.id, "yes"), /owning parent/);
  assert.throws(() => api.answer("parent", r.id, "old-attempt", question.id, "yes"), /Stale/);
  api.answer(
    "parent",
    r.id,
    r.args.attempt,
    question.id,
    "Retain the original requirement and revise the plan.",
  );
  assert.throws(() => api.answer("parent", r.id, r.args.attempt, question.id, "other"), /Stale/);
  const next = await api.resume("parent", r.id);
  assert.ok(next?.workflowId && store.get(next.handoff).args.entry === "revise");
  assert.equal(store.get(next.handoff).args.decision?.id, question.id);
  assert.match(store.get(next.handoff).args.decision!.answer, /original requirement/);
  assert.deepEqual(
    (await trace("revise", [done, clean, done, clean, done])).calls.map((c) => c.stage),
    ["Revise", "Review", "Apply", "Verify", "Archive"],
  );
});

test("eight independent rounds return the outstanding finding to the parent", async () => {
  const results = Array.from({ length: 8 }, (_, i) => [{ ...finding, evidence: "input-" + i }, done]).flat();
  results.pop();
  const { calls, outcome } = await trace("review", results);
  assert.equal(calls.filter((c) => c.stage === "Review").length, 8);
  assert.equal(calls.filter((c) => c.stage === "Revise").length, 7);
  assert.equal(outcome.kind, "blocked");
  assert.deepEqual(outcome.verdict.findings, [issue]);
});

test("Loop checks the installed skill at use and supplies it, or blocks the cleared writer before edits", async (t) => {
  for (const [problem, content, reason] of [
    ["matching", () => ({ path: "/openspec-update-change", digest: "abc", content: "Checked skill" }), undefined],
    ["unavailable", () => null, /installed skill is unavailable/],
    ["unreadable", () => { throw Error("permission denied"); }, /permission denied/],
    ["changed", () => ({ path: "/openspec-update-change", digest: "other", content: "Changed skill" }), /changed since admission/],
    ["moved", () => ({ path: "/elsewhere", digest: "abc", content: "Checked skill" }), /changed since admission/],
  ] as const) {
    const { api, store, publish, hooks } = harness(t);
    const handoff = (await api.start("parent", request))!.handoff;
    const r = store.get(handoff);
    store.update(r, (record) => {
      record.skills.Revise = { name: "openspec-update-change", path: "/openspec-update-change", digest: "abc" };
    });
    publish(r.id, "Revise");
    await api.status("parent", r.id);
    hooks.skillContent = content;
    const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Revise" as const };
    await api.phase("child", { ...scope, action: "begin", roots: ["/fixture"] });
    // The worker supplies no path or digest.
    if (!reason) {
      const opened = await api.phase("child", { ...scope, action: "opened" });
      assert.deepEqual(opened, { accepted: true, skill: { path: "/openspec-update-change", content: "Checked skill" } });
      assert.equal(store.get(r.id).clearance?.opened, true);
      continue;
    }
    await assert.rejects(api.phase("child", { ...scope, action: "opened" }), reason, problem);
    assert.equal(store.get(r.id).clearance?.opened, undefined, problem);
    // Work is refused until the skill is opened, but a blocked report is accepted.
    await assert.rejects(api.phase("child", { ...scope, action: "result", result: done }), /Open the selected installed skill/);
    const blocked = { ...done, kind: "blocked" as const, evidence: "Revise could not open openspec-update-change: " + problem };
    assert.equal(receiptRoute(stockPhaseResult(await api.phase("child", { ...scope, action: "result", result: blocked }))).kind, "blocked");
  }
});

test("documented Loop commands and workflow selectors match the shipped registrations", async () => {
  const { readFile, access } = await import("node:fs/promises");
  const { registration } = await import("../src/cli.ts");
  const commands = new Set(registration.commands.map((c) => c.name));
  for (const path of ["README.md", "PLUGIN_OVERVIEW.md", "skills/openspec-loop/SKILL.md"]) {
    const document = await readFile(path, "utf8");
    for (const [, name] of document.matchAll(/bb openspec-loop ([a-z-]+)/g))
      assert.ok(commands.has(name), path + " " + name);
    for (const [example] of document.matchAll(/bb workflows run [^`\n]+/g)) {
      assert.match(example, /--script /);
      assert.match(example, /--args /);
      assert.doesNotMatch(example, /--file|--name/);
    }
  }
  const manifest = JSON.parse(await readFile("package.json", "utf8"));
  for (const path of [
    manifest.bb.server,
    manifest.bb.host,
    "skills/openspec-loop/archive.mjs",
    "tests/stock-integration.py",
  ])
    await access(path);
});

test("Archive clearance selects the persisted action and early observation preserves the live call", async (t) => {
  const { api, store, db, reads, publish, snapshots, hooks } = harness(t);
  const { record } = store.create(target, request);
  const history = publish(record.id, "Archive");
  store.update(record, (r) => {
    r.workflowId = history.run.id;
    r.verified = verifiedEvidence;
    r.assessed = { id: "approved", workspace, invocation: ["archive", request.change] } as typeof r.assessed;
  });
  const scope = { handoff: record.id, attempt: record.args.attempt, phase: "Archive" as const };
  const observe = { ...scope, action: "observe" as const };
  const begin = { ...scope, action: "begin" as const, roots: [workspace.checkout] };
  await assert.rejects(api.phase("child", observe), /Begin this live call/);
  const cleared = await api.phase("child", begin);
  assert.ok(cleared && "nextAction" in cleared && cleared.nextAction?.kind === "run-helper");
  assert.equal("archive" in cleared, false);
  assert.deepEqual(cleared.nextAction, {
    kind: "run-helper", handoff: scope.handoff, attempt: scope.attempt, instruction: cleared.nextAction.instruction,
  });
  assert.match(cleared.nextAction.instruction, /installed openspec-loop.*archive\.mjs.*foreground.*handoff and attempt/);
  const before = db.serialize();
  const writes = () => db.prepare("SELECT total_changes()").pluck().get();
  const count = writes();
  const start = reads.length;
  const correction = await api.phase("child", observe);
  assert.ok(correction && "reason" in correction && correction.reason);
  assert.match(correction.reason, /requires a recorded archive intent/);
  assert.deepEqual((correction as { nextAction?: unknown }).nextAction, (cleared as { nextAction?: unknown }).nextAction);
  assert.deepEqual(reads.slice(start), ["snapshot"]);
  assert.equal(writes(), count);
  assert.deepEqual(db.serialize(), before);
  await assert.rejects(api.phase("other-child", observe), /No clearance/);
  await assert.rejects(api.phase("child", { ...observe, attempt: "expired" }), /current, bound/);
  snapshots.value = { ...domainEvidence, full: "changed" };
  await assert.rejects(api.phase("child", observe), /Fresh clean Verify/);
  snapshots.value = domainEvidence;

  hooks.openspec = () => ({ path: "/host/bin/openspec" });
  const info = await api.phase("child", { ...scope, action: "archive-info" });
  assert.equal((info as { openspec?: string }).openspec, "/host/bin/openspec", "the helper receives the host's resolution");
  delete hooks.openspec;

  hooks.gate = () => true;
  await api.phase("child", { ...scope, action: "authorize", pid: 4321 });
  assert.equal(record.args.intent, undefined);
  const awaiting = await api.phase("child", observe);
  assert.deepEqual(awaiting, {
    workflowResult: { kind: "awaiting-writer-settlement", checks: [], findings: [],
      evidence: "Archive is pending full writer settlement. The owning parent can run bb openspec-loop status " + record.id + " --json." },
  });
  const existing = await api.phase("child", begin);
  assert.ok(existing && "nextAction" in existing && existing.nextAction?.kind === "observe");
  assert.deepEqual(existing.nextAction, { kind: "observe", instruction: "Call openspec_loop_phase observe." });
  hooks.processes = () => [4321];
  const held = db.serialize();
  const beforeObserve = reads.length;
  assert.deepEqual(await api.phase("child", observe), awaiting);
  assert.deepEqual(reads.slice(beforeObserve), []);
  assert.deepEqual(db.serialize(), held);
});

test("two cleared Archives cannot authorize across a completed peer write", async (t) => {
  const { api, store, publish, hooks, bindFixture } = harness(t);
  async function ready(owner: string) {
    const ws = { ...workspace, checkout: "/" + owner, changeDir: workspace.changeDir + owner };
    const { record: r } = store.create({ ...target, owner, workspace: ws }, { ...request, change: owner });
    const h = publish(r.id, "Archive");
    store.update(r, (v) => {
      v.workflowId = h.run.id;
      v.verified = verifiedEvidence;
      v.assessed = {
        id: owner,
        workspace: ws,
        invocation: ["archive", owner],
        verified: domainEvidence,
      } as NonNullable<typeof v.assessed>;
    });
    const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Archive" as const };
    await api.phase("child", { ...scope, action: "begin", roots: [ws.checkout, ws.planningRoot] });
    return scope;
  }
  const first = await ready("first"),
    peer = await ready("peer");
  const calls: string[] = [];
  hooks.gate = async (intent) => {
    calls.push(intent.id);
    if (intent.id === "first") {
      const allowed = await api.phase("child", { ...peer, action: "authorize", pid: 4321 });
      assert.ok(allowed && "invocation" in allowed);
      const confirmed = store.finish(store.get(peer.handoff), { kind: "success", intentId: "peer" } as NonNullable<
        ReturnType<typeof store.get>["outcome"]
      >);
      store.release(confirmed);
    }
    return true;
  };
  await assert.rejects(
    api.phase("child", { ...first, action: "authorize", pid: 4322 }),
    /Peer closeout changed/,
  );
  assert.deepEqual(calls, ["first", "peer"]);
  assert.equal(store.get(first.handoff).intent, undefined);
});

test("changed task meaning after Apply starts records a scoped decision and completed work", async (t) => {
  const { api, store, publish, snapshots, workers } = harness(t);
  const r = store.get((await api.start("parent", request))!.handoff);
  const h = publish(r.id, "Apply");
  store.update(r, (v) => {
    v.workflowId = h.run.id;
    v.reviewed = domainEvidence;
    // Past the automatic limit the revision is an owner decision.
    v.autoRevisions = 2;
  });
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Apply" as const };
  await api.phase("child", { ...scope, action: "begin" });
  await api.phase("child", {
    ...scope,
    action: "opened",
  });
  snapshots.value = {
    ...domainEvidence,
    meaning: "different",
    full: "changed",
    completedTasks: ["- [x] Check greeting"],
  };
  const result = stockPhaseResult(await api.phase("child", { ...scope, action: "result", result: done }));
  assert.deepEqual(receiptRoute(result), { kind: "done", retryable: false, reroute: false, stop: true });
  const decision = store.get(r.id).decision!;
  assert.equal(decision.planRevision, true);
  assert.match(decision.consequence, /Check greeting/);
  h.run.status = "succeeded";
  h.calls[0].status = "succeeded";
  await assert.rejects(api.resume("parent", r.id), /pending decision/);
  h.run.status = h.calls[0].status = "running";
  api.answer("parent", r.id, scope.attempt, decision.id, "Revise with the new criterion");
  await assert.rejects(api.phase("child", { ...scope, action: "begin" }), new RegExp(decision.id));
  assert.deepEqual(stockPhaseResult(await api.phase("child", { ...scope, action: "result", result: done })), result);
  assert.equal(store.get(r.id).applied, undefined);
  h.run.status = h.calls[0].status = "succeeded";
  h.calls[0].result = result;
  const next = await api.resume("parent", r.id);
  assert.ok(next?.workflowId && store.get(next.handoff).args.entry === "revise");
  assert.equal(store.get(next.handoff).args.decision?.id, decision.id);
  const resumed = publish(r.id, "Revise");
  await api.status("parent", r.id);
  resumed.calls = [];
  async function deniedBeforeReview(phase: "Apply" | "Review") {
    const thread = "premature-" + phase;
    resumed.calls.push({ type: "call", id: thread, source: "live", status: "running",
      childThreadId: thread, phase, result: null });
    await assert.rejects(api.phase(thread, {
      handoff: r.id, attempt: store.get(r.id).args.attempt, phase, action: "begin",
    }), new RegExp(decision.id));
    resumed.calls.pop();
  }
  await deniedBeforeReview("Review");
  await deniedBeforeReview("Apply");
  const execute = Object.getPrototypeOf(async () => {}).constructor(
    "args",
    "agent",
    "phase",
    workflowSource.slice(workflowSource.indexOf("const text =")),
  );
  const stages: string[] = [];
  await execute(
    store.get(next.handoff).args,
    async (prompt: string, { phase }: { phase: "Revise" | "Review" | "Apply" | "Verify" }) => {
      stages.push(phase);
      // The second Verify is the automatic retry of the first block.
      const worker = phase + (stages.filter(stage => stage === phase).length > 1 ? "-retry" : "");
      const call = {
        id: worker,
        source: "live",
        status: "running",
        childThreadId: worker,
        phase,
        type: "call" as const,
        result: null as unknown,
        providerRetryAttempts: 0,
        repairAttempts: 0,
      };
      resumed.calls.push(call);
      workers.set(worker, { callId: worker, runId: resumed.run.id });
      const context = { attempt: store.get(next.handoff).args.attempt, handoff: r.id, phase };
      const begun = await api.phase(worker, { ...context, action: "begin" });
      const skill = r.skills[phase as "Apply" | "Verify" | "Revise"];
      if (skill)
        await api.phase(worker, { ...context, action: "opened" });
      if (phase === "Apply") {
        assert.doesNotMatch(prompt, /Check greeting/);
        assert.match(JSON.stringify((begun as { answers: unknown }).answers), /Check greeting/);
        assert.match(prompt, /Revisit affected completed tasks/);
        assert.equal(store.get(r.id).reviewed?.meaning, "different");
      }
      const verdict =
        phase === "Review" ? { ...clean, scope: "within-scope" as const, scopeReason: "Keeps the approved criteria" }
          : phase === "Verify" ? { ...clean, kind: "blocked" as const } : done;
      call.result = stockPhaseResult(await api.phase(worker, { ...context, action: "result", result: verdict }));
      call.status = "succeeded";
      if (phase === "Revise") await deniedBeforeReview("Apply");
      return call.result;
    },
    () => {},
  );
  assert.deepEqual(stages, ["Revise", "Review", "Apply", "Verify"]);
});

for (const scenario of ["Revise", "Apply", "Apply repair", "Verify"] as const)
  test(scenario + " checks the store mapping at clearance and skill opening", async (t) => {
    const stage = scenario === "Apply repair" ? "Apply" : scenario;
    const explicit = stage === "Apply";
    const { api, store, publish, hooks, bindFixture, workers } = harness(t);
    const { mkdtemp, realpath, mkdir, writeFile, readFile, cp, rm } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { command, resolveWorkspace } = await import("../src/host-workspace.ts");
    const { readTree } = await import("../src/host-evidence.ts");
    const root = await realpath(await mkdtemp(join(tmpdir(), "loop-planning-root-")));
    t.after(() => rm(root, { recursive: true, force: true }));
    const checkout = join(root, "checkout"),
      original = join(root, "original"),
      other = join(root, "other");
    const env = { ...process.env, XDG_DATA_HOME: join(root, "registry") };
    await mkdir(checkout);
    await command("git", ["init", "-q"], checkout);
    for (const dir of ["changes", "specs"]) await mkdir(join(original, "openspec", dir), { recursive: true });
    await writeFile(join(original, "openspec", "config.yaml"), "schema: spec-driven\n");
    await command(
      "openspec",
      ["store", "register", original, "--id", "selected", "--yes", "--json"],
      checkout,
      undefined,
      env,
    );
    await cp(original, other, { recursive: true });
    if (!explicit) {
      await mkdir(join(checkout, "openspec"));
      await writeFile(join(checkout, "openspec", "config.yaml"), "store: selected\n");
    }
    const shared = join(env.XDG_DATA_HOME, "openspec", "stores", "registry.yaml");
    const registration = await readFile(shared);
    const remap = () =>
      writeFile(
        shared,
        JSON.stringify({ version: 1, stores: { selected: { backend: { type: "git", local_path: other } } } }),
      );
    hooks.preflight = (input) =>
      resolveWorkspace({ ...input, cwd: checkout, checkout }, undefined, (tool, args, cwd, signal) =>
        command(tool, args, cwd, signal, env),
      );
    const r = store.get(
      (await api.start("parent", { ...request, ...(explicit && { store: "selected" }) }))!.handoff,
    );
    assert.equal(r.workspace.planningRoot, original);
    for (const root of [original, other]) {
      const changeDir = join(root, "openspec", "changes", request.change);
      await mkdir(changeDir);
      await writeFile(join(changeDir, "tasks.md"), "- [ ] Work in " + root);
    }
    const baseline = await readTree(other);
    const h = publish(r.id, stage);
    await api.status("parent", r.id);
    hooks.identity = () => "admitted";
    store.update(store.get(r.id), (v) => {
      if (stage === "Apply" || stage === "Verify") v.reviewed = domainEvidence;
      if (stage === "Verify" || scenario === "Apply repair") v.applied = domainEvidence;
      if (scenario === "Apply repair") {
        const previous = {
          ...h.calls[0],
          phase: "Verify",
          id: "verify",
          status: "succeeded",
          result: finding,
          childThreadId: "verifier",
        };
        h.calls.unshift(previous);
        workers.set("verifier", { callId: previous.id, runId: h.run.id });
        v.latest = {
          phase: "Verify",
          child: "verifier",
          call: previous.id,
          attempt: r.args.attempt,
          fingerprint: domainEvidence.full,
          result: finding,
        };
      }
    });
    if (scenario === "Apply repair") h.calls[0].result = receiptOf(store.get(r.id));
    const scope = { handoff: r.id, attempt: r.args.attempt, phase: stage };
    await remap();
    await assert.rejects(api.phase("child", { ...scope, action: "begin" }), /planning root changed/);
    assert.equal(store.get(r.id).clearance, undefined);
    await writeFile(shared, registration);
    await api.phase("child", { ...scope, action: "begin" });
    await remap();
    await assert.rejects(
      api.phase("child", {
        ...scope,
        action: "opened",
      }),
      /planning root changed/,
    );
    assert.ok(!store.get(r.id).clearance?.opened);
    h.run.status = "cancelled";
    h.calls.at(-1)!.status = "cancelled";
    const resumed = await api.resume("parent", r.id);
    assert.ok(resumed?.workflowId);
    publish(r.id, stage);
    await api.status("parent", r.id);
    await assert.rejects(
      api.phase("child", { ...scope, attempt: store.get(resumed.handoff).args.attempt, action: "begin" }),
      /planning root changed/,
    );
    assert.deepEqual(await readTree(other), baseline);
  });

type TestStage = "Review" | "Revise" | "Apply" | "Verify" | "Archive";
type TestDecision = { kind: "routine" | "scope" | "permission"; question: string; evidence: string; consequence: string; planRevision: boolean };

// Drive the shipped script and Loop endpoint with distinct stock calls and workers.
type RunResult =
  | typeof done
  | typeof clean
  | typeof finding
  | (Omit<typeof clean, "kind"> & { kind: "blocked"; retryable?: boolean });
type Respond =
  | RunResult
  | { stockOnly: unknown }
  | { fail: string; finishedAt?: number }
  | { result: RunResult; decision?: TestDecision };
function stockPhaseResult(response: unknown): unknown {
  return response && typeof response === "object" && "workflowResult" in response ? response.workflowResult : response;
}
async function phaseRun(f: ReturnType<typeof harness>, id: string) {
  const r = f.store.get(id);
  const history = f.publish(id, "Review");
  await f.api.status(r.owner, id);
  history.calls = [];
  history.run.phase = null;
  f.workers.delete("child");
  const failedWorkers = new Map<string, string>();
  const priorLifecycle = f.hooks.lifecycle;
  const priorRetry = f.hooks.retryDecision;
  f.hooks.lifecycle = worker => {
    if (!failedWorkers.has(worker)) return priorLifecycle?.(worker);
    const events = lifecycleEvents(worker, "spawn", "failed");
    Object.assign(events.at(-1)!.data, { error: { message: failedWorkers.get(worker) } });
    return events;
  };
  f.hooks.retryDecision = worker => failedWorkers.has(worker) ? { requestId: "spawn", decision: { kind: "decline" } } : priorRetry?.(worker) ?? null;
  function spawn(stage: TestStage) {
    const callId = r.args.attempt + "-" + history.calls.length;
    const thread = "worker-" + callId;
    const call: History["calls"][number] = {
      type: "call",
      id: callId,
      phase: stage,
      childThreadId: thread,
      source: "live",
      status: "running",
      result: null,
      providerRetryAttempts: 0,
      repairAttempts: 0,
      runId: history.run.id,
    };
    history.calls.push(call);
    history.run.phase = stage;
    f.workers.set(thread, { callId, runId: history.run.id });
    const scope = { handoff: id, attempt: r.args.attempt, phase: stage };
    const phase = async (input: Omit<Parameters<typeof f.api.phase>[1], keyof typeof scope>) =>
      f.api.phase(thread, phaseInput.parse({ ...scope, ...input }));
    const skill = r.skills[stage as keyof typeof r.skills];
    const opened = () => skill && phase({ action: "opened" });
    return { call, phase, opened, thread };
  }
  async function open(stage: TestStage) {
    const { call, phase, opened, thread } = spawn(stage);
    const cleared = await phase({ action: "begin", roots: [workspace.checkout] });
    await opened();
    return { call, phase, opened, cleared, thread };
  }
  async function begin(stage: TestStage) {
    const { call, phase } = await open(stage);
    return async (result: RunResult, decision?: TestDecision) => {
      call.result = stockPhaseResult(await phase({ action: "result", result, decision }));
      call.status = "succeeded";
      return call.result;
    };
  }
  function fail(call: History["calls"][number], error: string, finishedAt = Date.now()) {
    Object.assign(call, { status: "failed", error, startedAt: 1, lastActivityAt: 1, finishedAt });
    failedWorkers.set(call.childThreadId!, error);
  }
  function cancel() {
    history.run.status = "cancelled";
    history.run.error = "Owner cancelled fixture";
    for (const call of history.calls) if (call.status === "running") call.status = "cancelled";
  }
  async function execute(
    respond: (phase: TestStage, prompt: string, cleared: Awaited<ReturnType<typeof open>>["cleared"]) => Respond,
  ) {
    const script = Object.getPrototypeOf(async () => {}).constructor(
      "args",
      "agent",
      "phase",
      workflowSource.slice(workflowSource.indexOf("const text =")),
    );
    return await script(
      r.args,
      async (prompt: string, { phase }: { phase: TestStage }) => {
        const { call, phase: send, cleared } = await open(phase);
        const response = respond(phase, prompt, cleared);
        if ("fail" in response) {
          fail(call, response.fail, response.finishedAt);
          Object.assign(history.run, { status: "failed", error: response.fail, result: null });
          throw new Error(response.fail);
        }
        if ("stockOnly" in response) {
          // Stock saved a result without an accepted Loop verdict.
          call.result = response.stockOnly;
          call.status = "succeeded";
          return call.result;
        }
        const { result, decision } = "result" in response ? response : { result: response } as {
          result: RunResult; decision?: TestDecision };
        call.result = stockPhaseResult(await send({ action: "result", result, decision }));
        call.status = "succeeded";
        return call.result;
      },
      () => {},
    );
  }
  return { begin, open, spawn, cancel, execute, fail, history };
}

for (const [action, origin] of [["Apply", "begin"], ["Repair", "result"]] as const)
  test(action + " preserves a drift decision first recorded at " + origin, async (t) => {
    const f = harness(t);
    const id = (await f.api.start("parent", request))!.handoff;
    // Past the automatic limit the drift is an owner decision.
    f.store.update(f.store.get(id), v => { v.autoRevisions = 2; });
    const run = await phaseRun(f, id);
    await (await run.begin("Review"))(clean);
    if (action === "Repair") {
      await (await run.begin("Apply"))(done);
      await (await run.begin("Verify"))(finding);
    }
    const applied = f.store.get(id).applied;
    const { phase, opened } = await run.open("Apply");
    const drift = { ...domainEvidence, full: "changed", meaning: "different" };
    f.snapshots.value = drift;
    if (origin === "begin")
      await assert.rejects(phase({ action: "begin" }), /Answer the pending owner decision/);
    else
      await phase({ action: "result", result: done });
    const original = f.store.get(id).decision!;
    assert.ok(original.id);
    const replacement = {
      question: "Replace the decision?", evidence: "Replacement evidence",
      consequence: "Replacement consequence", kind: "routine" as const, planRevision: false,
    };
    for (const [snapshot, process] of [[drift, "pid:1234 first"], [domainEvidence, "pid:5678 second"]] as const) {
      f.snapshots.value = snapshot;
      await assert.rejects(phase({ action: "begin" }), new RegExp(original.id));
      await assert.rejects(opened()!, new RegExp(original.id));
      const accepted = stockPhaseResult(await phase({
        action: "result", result: blocked, decision: replacement, processes: [process],
      }));
      const current = f.store.get(id);
      assert.deepEqual(current.latest?.result, blocked);
      assert.equal(current.latest?.blocker?.evidence, original.evidence);
      assert.deepEqual(accepted, receiptOf(current));
      assert.deepEqual(current.decision, original);
      assert.equal(current.latest?.fingerprint, snapshot.full);
      assert.deepEqual(current.applied, applied);
    }
    const current = f.store.get(id);
    const processes = ["pid:1234 first", "pid:5678 second"];
    assert.deepEqual(current.clearance?.processes, processes);
    assert.deepEqual(current.writerEvidence?.grants.at(-1)?.processes, processes);
    assert.deepEqual(stockPhaseResult(await phase({ action: "result", result: done })), receiptOf(f.store.get(id)));
    assert.deepEqual(f.store.get(id).latest?.result, done);
  });

test("Apply resumes only after a fresh bound clarification", async (t) => {
  const { f, id, run: first } = await startedRun(t, true);
  await (await first.begin("Review"))(clean);
  const firstRequest = { question: "Wait for the first input?", evidence: "First input is absent",
    consequence: "Wait for first input delivery", kind: "routine" as const, planRevision: false };
  const replacementRequest = { question: "Use the replacement input?", evidence: "Replacement input is available",
    consequence: "Use the selected replacement input", kind: "routine" as const, planRevision: false };
  const firstReport = { ...blocked, evidence: "First Apply report", retryable: true };
  const replacementReport = { ...blocked, evidence: "Replacement Apply report" };
  const laterReport = { ...done, evidence: "Follow-up Apply report" };
  const answer = "Proceed with the alternate input";
  // The first block is retried by a fresh worker. Its own block reaches the owner.
  const firstBlock = await first.open("Apply");
  firstBlock.call.result = stockPhaseResult(await firstBlock.phase({ action: "result", result: firstReport, decision: firstRequest }));
  firstBlock.call.status = "succeeded";
  assert.equal(f.store.get(id).decision, undefined);
  const { call, phase, opened } = await first.open("Apply");
  await phase({ action: "result", result: replacementReport, decision: replacementRequest });
  const current = f.store.get(id);
  f.api.answer("parent", id, current.args.attempt, current.decision!.id, answer);
  const answered = f.store.get(id).decision;
  await assert.rejects(phase({ action: "begin" }), new RegExp(answered!.id));
  await assert.rejects(opened()!, new RegExp(answered!.id));
  call.result = stockPhaseResult(await phase({ action: "result", result: laterReport }));
  assert.deepEqual(f.store.get(id).latest?.result, laterReport);
  assert.equal(f.store.get(id).latest?.blocker?.evidence, answered!.evidence);
  assert.deepEqual(call.result, receiptOf(f.store.get(id)));
  assert.deepEqual(f.store.get(id).decision, answered);
  assert.equal(f.store.get(id).applied, undefined);
  call.status = "succeeded";
  first.cancel();

  await f.reload().resume("parent", id);
  const resumed = f.store.get(id);
  assert.notEqual(resumed.args.attempt, current.args.attempt);
  assert.deepEqual(resumed.args.decision, answered);
  assert.deepEqual(resumed.args.answers, [answered]);
  const next = await phaseRun(f, id);
  const stages: TestStage[] = [];
  await next.execute((stage, prompt, cleared) => {
    stages.push(stage);
    if (stage !== "Review") return proceed(stage);
    assert.ok("clearance" in cleared);
    assert.deepEqual(cleared.answers, [{ id: answered!.id, answer, kind: replacementRequest.kind, planRevision: false,
      fromRequest: call.id, firstBlock: firstBlock.call.id, retryBlock: call.id }]);
    const accepted = new Map(cleared.accepted.map(entry => [entry.acceptanceId ?? entry.call, entry]));
    assert.equal(accepted.size, cleared.accepted.length);
    const original = accepted.get(call.id);
    assert.deepEqual(original?.requested, replacementRequest);
    assert.deepEqual(original?.result, replacementReport);
    assert.deepEqual(accepted.get(firstBlock.call.id)?.requested, firstRequest);
    assert.deepEqual(accepted.get(firstBlock.call.id)?.result, firstReport);
    const latest = accepted.get(cleared.evidence.Apply);
    assert.equal(latest?.call, call.id);
    assert.notEqual(latest?.acceptanceId, undefined);
    assert.deepEqual(latest?.result, laterReport);
    assert.equal(latest?.requested, undefined);
    assert.deepEqual(latest?.blocker, { kind: "decision", decisionId: answered!.id });
    const delivered = JSON.stringify(cleared);
    for (const value of [firstRequest.question, firstRequest.evidence, firstRequest.consequence,
      replacementRequest.question, replacementRequest.evidence, replacementRequest.consequence,
      firstReport.evidence, replacementReport.evidence, laterReport.evidence, answer]) {
      assert.ok(!prompt.includes(value), value);
      assert.equal(delivered.split(value).length - 1, 1, value);
    }
    return scoped;
  });
  assert.deepEqual(stages, ["Review", "Apply", "Verify", "Archive"]);
  assert.deepEqual(f.store.get(id).applied, domainEvidence);
});

test("Apply retries a transient block without a decision", async (t) => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const run = await phaseRun(f, id);
  await (await run.begin("Review"))(clean);
  const { phase, opened } = await run.open("Apply");
  const transient = { ...blocked, evidence: "Dependency temporarily unavailable", retryable: true };
  const first = stockPhaseResult(await phase({ action: "result", result: transient }));
  assert.deepEqual(f.store.get(id).latest?.result, transient);
  assert.equal(f.store.get(id).latest?.retryable, true);
  assert.deepEqual(first, receiptOf(f.store.get(id)));
  assert.equal(f.store.get(id).decision, undefined);
  await phase({ action: "begin" });
  await opened();
  await phase({ action: "result", result: done });
  assert.deepEqual(f.store.get(id).applied, domainEvidence);
});

test("Verify denies clearance when stock-only Apply completion conflicts with Loop's block", async (t) => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  f.store.update(f.store.get(id), v => { delete v.args.coordinatorVersion; });
  const run = await phaseRun(f, id);
  await (await run.begin("Review"))(clean);
  const { call, phase } = await run.open("Apply");
  f.snapshots.value = { ...domainEvidence, full: "changed", meaning: "different" };
  const accepted = receiptRoute(stockPhaseResult(await phase({ action: "result", result: done })));
  f.snapshots.value = domainEvidence;
  assert.equal(accepted.kind, "done");
  assert.equal(accepted.reroute, true);
  // The stock result is a verdict, not the receipt Loop issued for the revision route.
  call.result = done;
  call.status = "succeeded";
  await assert.rejects(run.begin("Verify"), /Stock result differs from the independently recorded phase evidence/);
  assert.equal(f.store.get(id).clearance?.phase, "Apply");
});

for (const variant of ["receipt", "trailing newline", "copied verdict", "stale checkout"] as const)
  test("Archive clearance after clean Verify with " + variant, async (t) => {
    const f = harness(t);
    f.hooks.prepare = () => ({ id: "intent", verified: domainEvidence });
    const id = (await f.api.start("parent", request))!.handoff;
    const run = await phaseRun(f, id);
    await (await run.begin("Review"))({ ...clean, evidence: "  " + clean.evidence + "\n" });
    assert.deepEqual(f.store.get(id).latest?.result, { ...clean, evidence: "  " + clean.evidence + "\n" });
    await (await run.begin("Apply"))(done);

    const report = { ...clean, evidence: variant === "receipt" ? "All checks passed" : "All checks passed\n" };
    const { call, phase } = await run.open("Verify");
    if (variant === "trailing newline") {
      await assert.rejects(phase({ action: "result", result: { ...report, evidence: " \t\n" } }), /"evidence"/);
    }
    const accepted = stockPhaseResult(await phase({ action: "result", result: report }));
    const latest = f.store.get(id).latest;
    assert.equal(latest?.fingerprint, domainEvidence.full);
    assert.deepEqual(latest?.result, report);
    assert.deepEqual(accepted, receiptOf(f.store.get(id)));
    call.status = "succeeded";
    call.result = accepted;

    if (variant === "copied verdict") {
      // A copy of Loop's saved verdict, even an identical one, is not the issued receipt.
      call.result = report;
      await assert.rejects(run.open("Archive"), /Stock result differs from the independently recorded phase evidence at receipt/);
    } else if (variant === "stale checkout") {
      f.snapshots.value = { ...domainEvidence, full: "changed checkout" };
      await assert.rejects(run.open("Archive"), /Fresh clean Verify is required/);
    } else {
      await run.open("Archive");
    }
  });

for (const [read, description] of [[1, "initial"], [2, "final"]] as const) {
  test("Archive refuses missing Verify history on the " + description + " live read before granting authority", async t => {
    const { f, id, run } = await receiptRun(t);
    await (await run.begin("Review"))(clean);
    await (await run.begin("Apply"))(done);
    await (await run.begin("Verify"))(clean);
    const archive = run.spawn("Archive");
    const before = f.store.get(id);
    const history = f.stock.history;
    let reads = 0;
    f.stock.history = async (...args) => {
      const current = await history(...args);
      return ++reads === read ? { ...current, calls: [archive.call] } : current;
    };

    const begin = () => archive.phase({ action: "begin", roots: [workspace.checkout] });
    await assert.rejects(begin(), /Stock history is missing the accepted predecessor.*Archive/);
    assert.equal(reads, read);
    assert.deepEqual(omitRefusal(f.store.get(id)), before);

    f.stock.history = history;
    const cleared = await begin();
    assert.ok("nextAction" in cleared && cleared.nextAction?.kind === "run-helper");
    const after = f.store.get(id);
    assert.equal(after.clearance?.call, archive.call.id);
    assert.deepEqual(after.writerEvidence.grants.slice(before.writerEvidence.grants.length), [
      { run: run.history.run.id, attempt: before.args.attempt, call: archive.call.id, child: archive.thread, phase: "Archive" },
    ]);

    f.stock.history = async (...args) => ({ ...await history(...args), calls: [archive.call] });
    assert.deepEqual(await begin(), cleared);
    assert.deepEqual(f.store.get(id), after);
  });
}

test("Retry recognition works from the receipt of a recorded retryable block", async (t) => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const run = await phaseRun(f, id);
  await (await run.begin("Review"))(clean);
  const apply = await run.open("Apply");
  const transient = { ...blocked, evidence: "Dependency temporarily unavailable", retryable: true };
  apply.call.result = stockPhaseResult(await apply.phase({ action: "result", result: transient }));
  apply.call.status = "succeeded";
  assert.equal(receiptRoute(apply.call.result).retryable, true);
  const retry = await run.open("Apply");
  assert.ok(f.store.get(id).automatic?.some((step) => step.kind === "blocked-retry"));
  retry.call.result = stockPhaseResult(await retry.phase({ action: "result", result: done }));
  assert.deepEqual(f.store.get(id).applied, domainEvidence);
});

for (const reason of ["tracked work is incomplete", "Could not assess archive"])
  test("Native assessment preserves clean Verify before Archive when " + reason, async (t) => {
    const f = harness(t);
    f.hooks.prepare = () => { throw new Error(reason); };
    const id = (await f.api.start("parent", request))!.handoff;
    const run = await phaseRun(f, id);
    await (await run.begin("Review"))(clean);
    await (await run.begin("Apply"))(done);

    await (await run.begin("Verify"))({ ...clean, evidence: "  All checks passed\n" });
    const accepted = f.store.get(id).latest!.result as { kind: string; evidence: string };
    assert.equal(accepted.kind, "clean");
    assert.equal(accepted.evidence, "  All checks passed\n");
    assert.ok(f.store.get(id).latest?.blocker?.evidence.includes(reason));
    await assert.rejects(run.open("Archive"), /Phase gate/);
  });

for (const checker of ["Review", "Verify"] as const)
  test(checker + " keeps the located findings and repair evidence in the recheck's clearance", async (t) => {
    const f = harness(t);
    const id = (await f.api.start("parent", request))!.handoff;
    f.hooks.prepare = () => ({ id: "intent", verified: domainEvidence });
    const run = await phaseRun(f, id);
    const repair = { ...done, evidence: "Fixed empty input handling", checks: ["Exercised the empty case"] };
    const writer = checker === "Review" ? "Revise" : "Apply";
    let visits = 0;
    const stages: TestStage[] = [];
    await run.execute((stage, prompt, cleared) => {
      stages.push(stage);
      if (stage === checker) {
        visits++;
        if (visits === 1) return finding;
        // Loop delivers the original evidence in the begin clearance; the prompt carries only receipts.
        const delivered = JSON.stringify(cleared);
        for (const field of [...Object.values(issue), repair.evidence, ...repair.checks])
          assert.ok(delivered.includes(field), `missing on ${checker} visit ${visits}: ${field}`);
        for (const field of [...Object.values(issue), repair.evidence])
          assert.ok(!prompt.includes(field), `copied into the ${checker} prompt: ${field}`);
        return clean;
      }
      if (stage === writer && visits === 1) return repair;
      if (stage === "Archive" || (checker === "Review" && stage === "Apply")) return { ...done, kind: "blocked" };
      return stage === "Review" ? clean : done;
    });
    const prefix = checker === "Review" ? [] : ["Review", "Apply"];
    const next = checker === "Review" ? ["Apply"] : ["Archive"];
    assert.deepEqual(stages, [...prefix, checker, writer, checker, ...next]);
  });

for (const checker of ["Review", "Verify"] as const)
  test(checker + " rechecks located findings and repair evidence after cancellation", async (t) => {
    const f = harness(t);
    const id = (await f.api.start("parent", request))!.handoff;
    f.hooks.prepare = () => ({ id: "intent", verified: domainEvidence });
    const run = await phaseRun(f, id);
    if (checker === "Verify") {
      await (
        await run.begin("Review")
      )(clean);
      await (
        await run.begin("Apply")
      )(done);
    }
    await (await run.begin(checker))(finding);
    const located = f.store.get(id).acceptances!.at(-1)!;
    const repair = {
      ...done,
      evidence: "Handled empty input in the repaired file",
      checks: ["Ran the empty input regression"],
    };
    await (await run.begin(checker === "Review" ? "Revise" : "Apply"))(repair);
    const acceptedRepair = f.store.get(id).acceptances!.at(-1)!;
    run.cancel();
    const resumed = await f.api.resume("parent", id);
    assert.ok(resumed?.workflowId);
    assert.deepEqual(f.store.get(resumed.handoff).args.rechecks?.[checker], { verdict: located, repairs: [acceptedRepair] });
    const fresh = await phaseRun(f, id);
    let checked = false;
    await fresh.execute((stage, _prompt, cleared) => {
      if (stage === checker) {
        checked = true;
        assert.ok("clearance" in cleared);
        const repairCalls = checker === "Verify" ? [acceptedRepair.call, fresh.history.calls.at(-2)!.id] : [acceptedRepair.call];
        assert.deepEqual(cleared.rechecks?.[checker], { verdict: located.call, repairs: repairCalls });
        assert.deepEqual(cleared.accepted.find(a => a.call === located.call)?.result, finding);
        assert.deepEqual(cleared.accepted.find(a => a.call === acceptedRepair.call)?.result, repair);
        assert.equal(JSON.stringify(cleared).split(JSON.stringify(repair.evidence)).length - 1, 1);
        return clean;
      }
      if (stage === "Review" || stage === "Verify") return clean;
      if (stage === "Archive") return { ...clean, kind: "blocked" };
      return done;
    });
    assert.ok(checked);
    fresh.cancel();
    const next = await f.api.resume("parent", id);
    assert.ok(next?.workflowId && !f.store.get(next.handoff).args.rechecks?.[checker]);
  });

test("owner answers stay ordered and only accepted Revise work advances the pending decision", async (t) => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const stop = { ...clean, kind: "blocked" as const };
  async function ask(
    run: Awaited<ReturnType<typeof phaseRun>>,
    stage: TestStage,
    question: string,
    answer: string,
    planRevision: boolean,
  ) {
    await (
      await run.begin(stage)
    )(stop, {
      kind: planRevision ? "scope" : "routine",
      question,
      evidence: "Observed the current inputs",
      consequence: "Apply the owner answer",
      planRevision,
    });
    run.cancel();
    const r = f.store.get(id);
    assert.throws(() => f.api.answer("sibling", id, r.args.attempt, r.decision!.id, answer), /owning parent/);
    f.api.answer("parent", id, r.args.attempt, r.decision!.id, answer);
    return r.decision!.id;
  }
  const first = "Use the offline fixture for every subsequent check.";
  const second = "Revise the plan to include the approved criterion.";
  const third = "Include the fixture name in the report.";
  const firstId = await ask(await phaseRun(f, id), "Review", "How should checks run?", first, false);
  await f.api.resume("parent", id);
  const revision = await ask(await phaseRun(f, id), "Review", "Approve a plan revision?", second, true);
  async function resumeAt(entry: "review" | "revise") {
    const out = await f.api.resume("parent", id);
    assert.ok(out?.workflowId);
    assert.equal(f.store.get(out.handoff).args.entry, entry);
    assert.equal(f.store.get(out.handoff).args.revisionId, revision);
    return f.store.get(out.handoff).args;
  }
  await resumeAt("revise");
  (await phaseRun(f, id)).cancel(); // Stop before delivery.
  await resumeAt("revise");
  const interrupted = await phaseRun(f, id);
  await interrupted.begin("Revise");
  interrupted.cancel(); // Stop after opening the skill.
  await resumeAt("revise");
  const followup = await phaseRun(f, id);
  await ask(followup, "Revise", "How should the result be reported?", third, false);
  const args = await resumeAt("revise");
  assert.deepEqual(
    args.answers!.map((a) => a.answer),
    [first, second, third],
  );
  assert.throws(() => f.api.answer("parent", id, args.attempt, firstId, "replace the fixture"), /Stale/);
  const author = await phaseRun(f, id);
  await (
    await author.begin("Revise")
  )(done);
  author.cancel();
  await resumeAt("review");
  const checked = await phaseRun(f, id);
  const stages: TestStage[] = [];
  await checked.execute((stage, prompt, cleared) => {
    stages.push(stage);
    assert.doesNotMatch(prompt, new RegExp(first));
    assert.deepEqual(
      (cleared as unknown as { answers: { answer: string }[] }).answers.map((a: { answer: string }) => a.answer),
      [first, second, third],
    );
    return stage === "Review" ? scoped : stage === "Verify" ? stop : done;
  });
  assert.deepEqual(stages, ["Review", "Apply", "Verify"]);
  checked.cancel();
  const after = await f.api.resume("parent", id);
  assert.ok(after?.workflowId && !f.store.get(after.handoff).args.revisionId);
});

test("close history reconciles every page, row and index against one run", async () => {
  const run = {
    type: "run", id: "run", phase: "Apply", status: "succeeded", originThreadId: "parent",
    projectId: "project", environmentId: "env", args: {}, sourceHash: "hash", resumedFromRunId: null, resultAvailable: true, result: done
  };
  function pages(): Record<string, any>[][] {
    return [0, 10].map(cursor => {
      const count = cursor === 0 ? 10 : 1;
      return [cursor ? { ...run, type: "run-reference" } : { ...run },
      ...Array.from({ length: count }, (_, i) => ({
        type: "call", id: "c" + (cursor + i), runId: "run",
        callIndex: cursor + i, status: "succeeded", phase: "Apply", childThreadId: "worker" + i, source: "live", resultAvailable: true, result: done
      })),
      {
        type: "page", runId: "run", cursor, limit: 10, returned: count, totalCalls: 11,
        nextCursor: cursor ? null : 10, hasMore: !cursor
      }];
    });
  }
  const read = (rows: ReturnType<typeof pages>) => readHistory("run",
    async cursor => rows[cursor === 0 ? 0 : 1].map(row => JSON.stringify(row)).join("\n"), true);
  assert.equal((await read(pages())).calls.length, 11);
  for (const breakPage of [
    (rows: ReturnType<typeof pages>) => rows[1].splice(1, 1),
    (rows: ReturnType<typeof pages>) => rows[1][1].id = "c0",
    (rows: ReturnType<typeof pages>) => rows[1][1].callIndex = 9,
    (rows: ReturnType<typeof pages>) => rows[1][1].runId = "other",
    (rows: ReturnType<typeof pages>) => rows[1][0].id = "other",
    (rows: ReturnType<typeof pages>) => rows[1][0].status = "running",
    (rows: ReturnType<typeof pages>) => rows[1].at(-1)!.totalCalls = 12,
    (rows: ReturnType<typeof pages>) => rows[0].at(-1)!.returned = 9,
    (rows: ReturnType<typeof pages>) => rows[0].at(-1)!.cursor = 1,
    (rows: ReturnType<typeof pages>) => rows[0].at(-1)!.nextCursor = null,
  ]) {
    const rows = pages();
    breakPage(rows);
    await assert.rejects(read(rows), /history|stock call/);
  }
});

function closeFixture(t: TestContext, phase = "Apply") {
  const f = harness(t);
  const { record } = f.store.create(target, request);
  const h = f.publish(record.id, phase);
  h.run.status = h.calls[0].status = "succeeded";
  h.calls[0].result = blocked;
  const phases = ["Review", "Revise", "Apply", "Verify", "Archive"];
  const prefix = phases.slice(0, phases.indexOf(phase)).map(stage => {
    const id = stage.toLowerCase(), childThreadId = id + "-worker";
    f.workers.set(childThreadId, { callId: id, runId: h.run.id });
    const result = stage === "Review" || stage === "Verify" ? clean : done;
    return { ...h.calls[0], id, phase: stage, childThreadId, result };
  });
  h.calls.unshift(...prefix);
  h.run.result = phase === "Apply" ? { kind: "blocked", applied: blocked } : blocked;
  f.store.update(record, r => {
    r.workflowId = h.run.id;
    r.clearance = { phase, child: "child", call: "call", before: domainEvidence };
    r.writerEvidence!.grants.push({ run: h.run.id, attempt: r.args.attempt, phase, child: "child", call: "call" });
    r.latest = { phase, child: "child", call: "call", fingerprint: "hash", attempt: r.args.attempt, result: blocked };
  });
  // Stock relays only the receipt Loop issued for the accepted result.
  h.calls.find(call => call.id === "call")!.result = receiptOf(f.store.get(record.id));
  return { ...f, h, r: f.store.get(record.id) };
}

function failedVerifyFixture(t: TestContext) {
  const f = closeFixture(t, "Verify");
  const { h, r, store, hooks } = f;
  const apply = h.calls.at(-2)!;
  const failed = h.calls.at(-1)!;
  Object.assign(failed, { status: "failed", error: "Verify interrupted", result: null });
  Object.assign(h.run, { status: "failed", error: failed.error, result: null });
  hooks.identity = () => "admitted";
  store.update(r, record => {
    record.started = true;
    record.reviewed = record.applied = domainEvidence;
    record.latest = { attempt: r.args.attempt, phase: "Apply", call: apply.id, child: apply.childThreadId!,
      result: apply.result, fingerprint: domainEvidence.full };
  });
  apply.result = receiptOf(store.get(r.id));
  return { ...f, r: store.get(r.id), apply, failed };
}

test("strict and ordinary Verify recovery revalidate both settled predecessors against the original Apply", async t => {
  const { api, h, r, store, hooks, stock, workers, snapshots, dispatches, apply, failed } = failedVerifyFixture(t);
  const begin = (child: string) => api.phase(child, {
    action: "begin", phase: "Verify", handoff: r.id, attempt: store.get(r.id).args.attempt,
  });
  async function attach(runId: string, child: string) {
    const history = await stock.history(runId);
    history.run.phase = "Verify";
    history.calls.push({ ...failed, runId, id: child + "-call", childThreadId: child, status: "running", error: null });
    workers.set(child, { callId: child + "-call", runId });
    return history;
  }
  const original = store.get(r.id);
  const rejectResume = async (reason: RegExp) => {
    const saved = store.get(r.id), launches = dispatches.length;
    await assert.rejects(api.resume(r.owner, r.id, true), reason);
    assert.deepEqual(store.get(r.id), saved);
    assert.equal(dispatches.length, launches);
  };
  snapshots.value = { ...domainEvidence, full: "changed" };
  await rejectResume(/Checkout differs/);
  snapshots.value = domainEvidence;
  const first = (await api.resume(r.owner, r.id, true))!;
  const firstHistory = await attach(first.workflowId!, "first-recovery");
  assert.equal(firstHistory.run.resumedFromRunId, h.run.id);
  const rejectClearance = async (reason: RegExp) => {
    const saved = store.get(r.id), launches = dispatches.length;
    await assert.rejects(begin("first-recovery"), reason);
    assert.deepEqual(omitRefusal(store.get(r.id)), omitRefusal(saved));
    assert.equal(dispatches.length, launches);
  };
  const exactResult = apply.result;
  apply.result = { ...done, evidence: "different stock Apply result" };
  await rejectClearance(/stock Apply call differs/);
  apply.result = exactResult;
  const sourceHash = h.run.sourceHash;
  h.run.sourceHash = "changed";
  await rejectClearance(/reserved Verify checkpoint/);
  h.run.sourceHash = sourceHash;
  hooks.identity = () => "replaced";
  await rejectClearance(/pinned change directory/);
  hooks.identity = () => "admitted";
  hooks.preflight = () => ({ ...workspace, planningRoot: "/different" });
  await rejectClearance(/planning root changed/);
  delete hooks.preflight;
  snapshots.value = { ...domainEvidence, full: "changed" };
  await rejectClearance(/Checkout differs/);
  snapshots.value = domainEvidence;
  hooks.queue = id => id === "apply-worker" ? [{ id: "another-write" }] : [];
  await rejectClearance(/queued work or retry/);
  delete hooks.queue;
  const firstClearance = await begin("first-recovery");
  assert.ok("clearance" in firstClearance && firstClearance.clearance);
  Object.assign(firstHistory.run, { status: "failed", error: "interrupted again", result: null });
  Object.assign(firstHistory.calls[0], { status: "failed", error: "interrupted again" });

  const exactLatest = original.latest!;
  const intervening = { ...exactLatest, result: { ...done, evidence: "intervening accepted Apply" } };
  store.update(store.get(r.id), record => { record.latest = intervening; });
  await rejectResume(/stock Apply call differs/);
  store.update(store.get(r.id), record => {
    record.latest = { ...exactLatest, phase: "Verify", attempt: first.attempt,
      call: firstHistory.calls[0].id, child: "first-recovery", result: blocked };
  });
  await rejectResume(/no later accepted verdict/);
  store.update(store.get(r.id), record => { record.latest = exactLatest; });
  firstHistory.run.resumedFromRunId = "conflicting";
  await rejectResume(/Conflicting predecessor/);
  firstHistory.run.resumedFromRunId = h.run.id;
  h.run.sourceHash = "intervening-identity";
  await rejectResume(/Verify retry history does not match/);
  h.run.sourceHash = sourceHash;

  const second = (await api.resume(r.owner, r.id))!;
  const secondHistory = await attach(second.workflowId!, "second-recovery");
  assert.equal(secondHistory.run.resumedFromRunId, first.workflowId);
  assert.deepEqual(store.get(r.id).latest, original.latest);
  assert.deepEqual(dispatches.map(args => args.entry), ["verify", "verify"]);
  const before = store.get(r.id);
  store.update(before, record => {
    record.answers = [{ id: "intervening", answer: "changed", evidence: "new", consequence: "review", question: "scope?", kind: "routine" as const, planRevision: false }];
  });
  await assert.rejects(begin("second-recovery"), /Owner decisions changed/);
  assert.equal(store.get(r.id).clearance, undefined);
  store.update(store.get(r.id), record => { delete record.answers; });
  const secondClearance = await begin("second-recovery");
  assert.ok("clearance" in secondClearance && secondClearance.clearance);
});

test("settled Verify mismatch uses ordinary Review and preserves strict refusal and revision gates", async t => {
  const { api, h, r, store, snapshots, dispatches } = failedVerifyFixture(t);
  snapshots.value = { ...domainEvidence, full: "plan changed", meaning: "new scope" };
  const recovery = (await api.status(r.owner, r.id))?.recovery;
  assert.equal(recovery?.kind, "blocked");
  assert.match(recovery.blocker, /Checkout differs.*Use ordinary resume/);
  assert.ok(!("command" in recovery));
  await assert.rejects(api.resume(r.owner, r.id, true), /Checkout differs/);
  assert.deepEqual(store.get(r.id), r);
  // The plan change takes the automatic route: no owner decision, and resume carries the revision to Revise.
  const resumed = (await api.resume(r.owner, r.id))!;
  const { decision } = store.get(r.id);
  assert.equal(decision?.planRevision, true);
  assert.equal(decision?.automatic, true);
  assert.equal(store.get(r.id).predecessor, h.run.id);
  assert.equal(dispatches[0].entry, "revise");
  assert.equal(dispatches[0].revision?.id, decision!.id);
  assert.match(dispatches[0].revision!.finding.evidence, /observed new scope/);
  assert.deepEqual(dispatches[0].answers, []);
  assert.equal(dispatches[0].revisionId, decision!.id);
  assert.equal(resumed.checkoutReleased, false);
  assert.equal(resumed.decision, undefined);
  assert.equal(resumed.automaticSteps.at(-1)?.kind, "plan-revision");
});

test("owner status reports the settled Apply checkpoint and discards advice after a concurrent decision", async t => {
  const { api, r, store, hooks, dispatches, db } = failedVerifyFixture(t);
  const status = () => api.status(r.owner, r.id);
  const changes = () => Number(db.prepare("SELECT total_changes()").pluck().get());
  const before = changes();
  const first = await status();
  assert.equal(first?.recovery?.kind, "verify-only");
  assert.equal(first.recovery.command, "bb openspec-loop resume " + r.id + " --verify-only --json");
  assert.deepEqual(first.recovery.apply, r.latest);
  // A terminal Verify that needs the owner is neither running nor scheduled.
  assert.deepEqual([first.recoverySummary.state, first.recoverySummary.action], ["owner-action", first.recovery.command]);
  assert.equal(first.recovery.checkpoint.fingerprint, domainEvidence.full);
  assert.equal(first.checkoutReleased, false);
  assert.deepEqual(await status(), first);
  assert.deepEqual(store.get(r.id), r);
  assert.equal(changes(), before);

  const decision = { id: "waiting", question: "Proceed?", evidence: "new scope",
    consequence: "review", kind: "routine" as const, planRevision: false };
  const entered = gate(), finish = gate();
  hooks.snapshot = async () => { entered.open(); await finish.wait; return domainEvidence; };
  const pending = status();
  await Promise.race([entered.wait, pending.then(() => assert.fail("Status never assessed the checkpoint"))]);
  store.update(r, row => { row.decision = decision; });
  finish.open();
  const changed = await pending;
  assert.equal(changed?.workflowId, first.workflowId);
  assert.equal(changed?.attempt, first.attempt);
  assert.equal(changed?.recovery, undefined);
  assert.deepEqual(changed?.decision, decision);
  const blocked = (await status())?.recovery;
  assert.deepEqual(blocked, { kind: "blocked", blocker: "Error: Answer the pending decision waiting" });
  assert.equal(changes(), before + 1);
  assert.equal(dispatches.length, 0);
});

test("resume routes preserve durable receipts and apply only the requested side effects", async t => {
  const staleApproval = { run: "recorded-predecessor", command: "missing-exit", riskAcceptance: "Accept this one missing exit." };
  const cases = [
    // A launch also writes its dispatch and acknowledgement transactions.
    { state: "open archive intent", strict: /without an archive intent/, writes: 4, observations: 1, submissions: 0 },
    { state: "closed archive", strict: /open bound handoff/, writes: 0, observations: 0, submissions: 0 },
    { state: "changed inputs", strict: /Checkout differs/, writes: 5, observations: 0, submissions: 1 },
    { state: "accepted Verify findings", strict: /no later accepted verdict/, writes: 4, observations: 0, submissions: 1 },
  ];
  for (const { state, strict, writes, observations, submissions } of cases) {
    for (const mode of ["strict", "ordinary", "replay", "conflict", "new approval"]) {
      await t.test(state + " / " + mode, async t => {
        const archive = state.includes("archive");
        const settledReplay = state === "open archive intent" && (mode === "replay" || mode === "ordinary");
        const exception = settledReplay ? missingExitFixture(t) : undefined;
        const f = exception ?? (archive ? { ...closeFixture(t, "Archive"), failed: undefined } : failedVerifyFixture(t));
        const { api, db, store, r, failed, snapshots, hooks, dispatches } = f;
        const approval = exception?.approval ?? staleApproval;
        const intent = { id: "archive-intent", destination: "/archive/feature" } as NonNullable<typeof r.intent>;
        const outcome = {
          kind: "success" as const, change: request.change, intentId: intent.id, checks: ["verified"],
          active: workspace.changeDir, archive: intent.destination, specRoot: "/specs",
          differences: [], lastAction: "authorized", gitStatus: [], observation: "disk",
        };
        let observed = 0;
        hooks.observe = () => { observed++; return outcome; };
        if (exception) {
          const resumed = await api.resume(r.owner, r.id, true, approval);
          const successor = await exception.stock.history(resumed!.workflowId!);
          successor.run.status = "succeeded";
          successor.run.phase = "Archive";
          for (const phase of ["Verify", "Archive"]) {
            const id = "successor-" + phase;
            successor.calls.push({ ...exception.failed, phase, id, runId: successor.run.id, childThreadId: id,
              status: "succeeded", error: null, result: phase === "Verify" ? clean : done });
            exception.workers.set(id, { callId: id, runId: successor.run.id });
          }
        }
        if (archive) {
          store.reserve(store.get(r.id), intent, 4321, store.rootGeneration(r));
          if (state === "closed archive") store.release(store.finish(store.get(r.id), outcome));
        } else if (state === "changed inputs") {
          snapshots.value = { ...domainEvidence, full: "changed inputs", meaning: "changed criteria" };
        } else {
          store.update(r, row => {
            row.latest = { attempt: r.args.attempt, phase: "Verify", call: failed!.id, child: failed!.childThreadId!,
              result: finding, fingerprint: domainEvidence.full };
            row.acceptances = [{ ...row.latest, run: r.workflowId!, meaning: domainEvidence.meaning }];
          });
        }
        if (!exception && (mode === "replay" || mode === "conflict")) {
          store.update(store.get(r.id), row => {
            row.missingExitException = {
              ...approval, owner: r.owner, host: r.hostId, acceptedAt: 12, attempt: "earlier-attempt",
              sourceHash: r.sourceHash, recordedExitCode: null, commandSequence: 4, execFamily: "family",
              applyFingerprint: domainEvidence.full, runError: "failed run", callError: "failed call",
              call: "earlier-call", worker: "earlier-worker", archiveTime: 11, eventDigest: "events",
              limits: "One command only. Full process-family termination and the end of writes remain uncertain.",
              materialEventDigest: "material-events",
              observations: { commandLine: "command", cwd: "/fixture", providerSession: "session", turn: "turn",
                commandStartSequence: 1, interruptedSequence: 2, linkedTask: "task", taskStopSequence: 3, failedTurnSequence: 4 },
            };
          });
        }
        const saved = store.get(r.id);
        const hold = () => store.archiveHold(r.hostId, r.workspace.planningRoot);
        const priorHold = hold();
        const changes = () => Number(db.prepare("SELECT total_changes()").pluck().get());
        const before = changes();
        const previousSubmissions = dispatches.length;

        if (state === "closed archive" || state === "accepted Verify findings")
          assert.equal((await api.status(r.owner, r.id))?.recovery, undefined);
        if (mode === "strict") {
          await assert.rejects(api.resume(r.owner, r.id, true), strict);
        } else if (mode === "replay") {
          const receipt = await api.resume(r.owner, r.id, true, approval);
          assert.equal(receipt?.workflowId, saved.workflowId);
          assert.equal(receipt?.attempt, saved.args.attempt);
          assert.equal(receipt?.checkoutReleased, saved.closed === true);
          assert.deepEqual(receipt?.outcome, saved.outcome);
          assert.deepEqual(receipt?.missingExitException, saved.missingExitException);
        } else if (mode === "conflict") {
          await assert.rejects(api.resume(r.owner, r.id, true, { ...approval, command: "other-command" }), /exact request/);
        } else if (mode === "new approval") {
          await assert.rejects(api.resume(r.owner, r.id, true, approval),
            archive ? /open bound handoff before archive/ : /name the current failed run/);
        } else if (archive) {
          const receipt = await api.resume(r.owner, r.id);
          assert.equal(receipt?.disposition, "confirmed-archive");
          assert.equal(receipt.checkoutReleased, true);
          assert.equal(receipt.recovery, undefined);
        } else if (state === "changed inputs") {
          await api.resume(r.owner, r.id);
          assert.equal(dispatches[0].entry, "revise");
          assert.equal(store.get(r.id).decision?.automatic, true);
        } else {
          await api.resume(r.owner, r.id);
          assert.equal(dispatches[0].entry, "review");
          assert.deepEqual(dispatches[0].rechecks?.Verify?.verdict.result, finding);
        }

        const expected = mode === "ordinary" ? [writes, observations, submissions] : [0, 0, 0];
        assert.deepEqual([changes() - before, observed, dispatches.length - previousSubmissions], expected,
          "database writes, observations, submissions");
        if (expected[0] === 0) {
          assert.deepEqual(store.get(r.id), saved);
          assert.deepEqual(hold(), priorHold);
        }
      });
    }
  }
});

// Direct Verify findings continue to repair, which the direct Verify repair tests cover.
for (const result of [blocked, clean]) {
  test("direct Verify gates native Archive and preserves evidence after a " + result.kind + " verdict", async t => {
    const { api, h, r, store, hooks, stock, workers, dispatches, failed } = failedVerifyFixture(t);
    hooks.prepare = () => ({ id: "prepared", destination: "archive", verified: domainEvidence });
    const openFinding = { ...r.latest!, call: "earlier-verify", phase: "Verify", result: finding, run: h.run.id };
    const applyRepair = { ...r.latest!, run: h.run.id };
    store.update(r, record => {
      record.args.rechecks = { Verify: { verdict: openFinding, repairs: [] } };
      record.acceptances = [applyRepair];
    });
    const original = store.get(r.id);
    h.run.args = JSON.parse(JSON.stringify(original.args));
    const resumed = (await api.resume(r.owner, r.id))!;
    const successor = await stock.history(resumed.workflowId!);
    const phases: string[] = [];
    const script = Object.getPrototypeOf(async () => {}).constructor(
      "args", "agent", "phase", workflowSource.slice(workflowSource.indexOf("const text =")),
    );
    await script(dispatches[0], async (prompt: string, { phase }: { phase: "Verify" | "Archive" }) => {
      phases.push(phase);
      const child = "recovered-" + phases.length + "-" + phase;
      const call = { ...failed, phase, id: child + "-call", runId: successor.run.id,
        childThreadId: child, status: "running", error: null };
      successor.calls.push(call);
      successor.run.phase = phase;
      workers.set(child, { callId: call.id, runId: successor.run.id });
      const input = { phase, handoff: r.id, attempt: resumed.attempt };
      const clearance = await api.phase(child, { ...input, action: "begin", roots: [workspace.checkout] });
      assert.ok("clearance" in clearance && clearance.clearance);
      if (phase === "Archive") {
        assert.equal(result.kind, "clean");
        assert.equal(clearance.nextAction?.kind, "run-helper");
        return blocked;
      }
      assertNoDuplicatedContext(prompt);
      assert.deepEqual(clearance.rechecks?.Verify, { verdict: openFinding.call, repairs: [applyRepair.call] });
      assert.deepEqual(clearance.accepted.find(a => a.call === openFinding.call)?.result, finding);
      assert.deepEqual(clearance.accepted.find(a => a.call === applyRepair.call)?.result, applyRepair.result);
      const skill = clearance.skill!;
      await api.phase(child, { ...input, action: "opened" });
      call.result = stockPhaseResult(await api.phase(child, { ...input, action: "result", result }));
      call.status = "succeeded";
      return call.result;
    }, () => {});
    assert.deepEqual(phases, result.kind === "clean" ? ["Verify", "Archive"] : ["Verify"]);
    assert.equal(Boolean(store.get(r.id).assessed), result.kind === "clean");
    if (result.kind === "clean") return;
    successor.run.status = "succeeded";
    const saved = store.get(r.id);
    hooks.queue = id => id === "apply-worker" ? [{ id: "late-ancestor" }] : [];
    await assert.rejects(api.resume(r.owner, r.id), /queued work or retry/);
    assert.deepEqual(store.get(r.id), saved);
    delete hooks.queue;
    const repaired = await api.resume(r.owner, r.id);
    assert.ok(repaired?.workflowId);
    assert.equal(dispatches[1].entry, "review");
    assert.deepEqual(dispatches[1].rechecks?.Verify?.verdict.result, finding);
  });
}

function missingExitFixture(t: TestContext) {
  const f = failedVerifyFixture(t);
  const { h, hooks, workers, failed } = f;
  Object.assign(failed, { startedAt: 1, lastActivityAt: 1, finishedAt: 10 });
  workers.get("child")!.archived = true;
  hooks.thread = hooks.listed = id => id === "child" ? { status: "error", runtime: { displayStatus: "error" } } : {};
  hooks.lifecycle = id => {
    const rows = lifecycleEvents(id, "spawn", id === "child" ? "failed" : "completed");
    if (id === "child") Object.assign(rows.at(-1)!.data, { error: { message: failed.error } });
    return rows;
  };
  hooks.retryDecision = id => id === "child" ? { requestId: "spawn", decision: { kind: "decline" } } : null;
  const command = "missing-command";
  const item = { id: command, type: "commandExecution", command: "printf fixture", cwd: workspace.checkout };
  const scope = { kind: "turn", turnId: "spawn-turn" };
  const threadId = "child";
  const staleEvents = [
    { id: "cmd-start", seq: 1, type: "item/started", threadId, scope,
      data: { providerThreadId: "child-session", item: { ...item, status: "pending" } } },
    { id: "cmd-interrupt", seq: 2, type: "item/completed", threadId, scope,
      data: { providerThreadId: "child-session", item: { ...item, status: "interrupted" } } },
    { id: "task-stop", seq: 3, type: "item/backgroundTask/completed", threadId, scope: { kind: "thread" },
      data: { providerThreadId: "child-session", item: { id: "linked", type: "backgroundTask",
        taskType: "local_bash", taskStatus: "stopped", parentToolCallId: command, familyId: "fixture-exec" } } },
  ];
  const reusedCommand = [...staleEvents, {
    ...staleEvents[0], id: "another-start-same-command", seq: 4,
  }];
  hooks.events = id => id === "child" ? staleEvents : [];
  const approval = { run: h.run.id, command, riskAcceptance: "I accept the risk from the missing fixture exit." };
  return { ...f, approval, command, item, staleEvents, reusedCommand };
}

test("the owner exception waives one interrupted exit and refuses new writer or retry evidence", async t => {
  const { api, r, store, hooks, workers, snapshots, dispatches, stock, reload, failed,
    approval, command, item, staleEvents, reusedCommand, db } = missingExitFixture(t);
  const retry = () => api.resume(r.owner, r.id, true, approval);
  const status = () => api.status(r.owner, r.id);
  const expectBlocker = async (reason: RegExp) => {
    const report = await status();
    assert.equal(report?.recovery?.kind, "blocked");
    assert.match(report.recovery.blocker, reason);
    assert.ok(!("command" in report.recovery) && !("witness" in report.recovery));
    assert.equal(report.checkoutReleased, false);
    // An ineligible Verify has no command: the owner must act and the action stays unavailable.
    assert.deepEqual([report.recoverySummary.state, report.recoverySummary.cause, report.recoverySummary.action], ["owner-action", "blocked", "unavailable"]);
  };
  const cli = loopCommand(api);
  const before = db.prepare("SELECT total_changes()").pluck().get();
  const report = await status();
  assert.ok(report);
  const candidate = report.recovery;
  assert.equal(candidate?.kind, "missing-exit");
  assert.equal(candidate.command, "bb openspec-loop resume " + r.id + " --verify-only --json --failed-run " +
    approval.run + " --accept-missing-exit '" + command + "' --risk-acceptance ''");
  const { witness } = candidate;
  assert.deepEqual([witness.run, witness.call, witness.worker, witness.host, witness.command, witness.execFamily],
    [approval.run, failed.id, failed.childThreadId, r.hostId, command, "fixture-exec"]);
  assert.deepEqual([witness.observations.commandLine, witness.observations.cwd, witness.observations.linkedTask],
    [item.command, workspace.checkout, "linked"]);
  assert.match(witness.limits, /do not establish termination of the full process family or the end of write activity/);
  assert.match(candidate.instruction, /your own explicit risk-acceptance rationale/);
  assert.equal(report.stockError, failed.error);
  assert.equal(report.callError, failed.error);
  assert.equal(report.missingExitException, undefined);
  assert.ok(!("acceptedAt" in witness) && !("riskAcceptance" in witness));
  assert.deepEqual(await status(), report);
  const empty = await cli(candidate.command.split(" ").slice(2).map(arg => arg.replace(/^'|'$/g, "")),
    { threadId: r.owner } as Parameters<typeof cli>[1]);
  assert.equal(empty.exitCode, 1);
  assert.deepEqual(store.get(r.id), r);
  assert.equal(db.prepare("SELECT total_changes()").pluck().get(), before);
  assert.equal(dispatches.length, 0);

  const tooBroad = await cli(["resume", r.id, "--verify-only", "--failed-run", approval.run,
    "--accept-missing-exit", "another-command", "--accept-missing-exit", command,
    "--risk-acceptance", approval.riskAcceptance, "--json"], { threadId: r.owner } as Parameters<typeof cli>[1]);
  assert.equal(tooBroad.exitCode, 1);
  await assert.rejects(api.resume("sibling", r.id, true, approval), /owning parent/);
  await assert.rejects(api.resume(r.owner, r.id), /not settled/);
  await assert.rejects(api.resume(r.owner, r.id, true), /not settled/);
  const archivedError = hooks.thread;
  delete hooks.thread;
  delete hooks.listed;
  await assert.rejects(api.resume(r.owner, r.id), /Unsettled foreground operation: missing-command/);
  await assert.rejects(api.resume(r.owner, r.id, true), /Unsettled foreground operation: missing-command/);
  hooks.thread = hooks.listed = archivedError;
  await assert.rejects(api.resume(r.owner, r.id, true, { ...approval, command: "different" }), /no exact interrupted/);
  await assert.rejects(api.resume(r.owner, r.id, true, { ...approval, run: "different" }), /current failed run/);
  hooks.environment = () => ({ hostId: "different" });
  await assert.rejects(retry(), /original owner, active BB host and environment/);
  delete hooks.environment;
  hooks.events = id => id === "child" ? [...staleEvents, {
    ...staleEvents[0], id: "another-start", seq: 4, data: { providerThreadId: "child-session",
      item: { ...item, id: "another-command", status: "pending" } },
  }] : [];
  await assert.rejects(retry(), /Unsettled foreground operation: another-command/);
  await expectBlocker(/Unsettled foreground operation: another-command/);
  hooks.events = id => id === "child" ? reusedCommand : [];
  await assert.rejects(retry(), /no exact interrupted/);
  hooks.terminals = id => id === "child" ? [{ id: "still-writing-without-witness", status: "running" }] : [];
  hooks.queue = id => id === "child" ? [{ id: "retry-without-witness" }] : [];
  const ambiguous = await status();
  assert.equal(ambiguous?.recovery?.kind, "blocked");
  assert.ok(!("command" in ambiguous.recovery) && !("witness" in ambiguous.recovery));
  assert.ok(ambiguous.recovery.blocker.includes(
    "Run " + approval.run + ", call " + failed.id + ", worker child: Error: Unsettled terminal command still-writing-without-witness"));
  assert.match(ambiguous.recovery.blocker, /queued work or retry/);
  delete hooks.terminals;
  delete hooks.queue;
  assert.deepEqual(store.get(r.id), r);
  assert.equal(dispatches.length, 0);
  hooks.events = id => id === "child" ? staleEvents : [];
  hooks.backgroundTasks = id => ({ backgroundTasks: id === "child"
    ? [{ itemId: "active-task", taskType: "local_bash", description: "Active fixture writer" }] : [] });
  await expectBlocker(/active-task \(Active fixture writer\)/);
  delete hooks.backgroundTasks;
  hooks.queue = id => id === "child" ? [{ id: "queued-retry" }] : [];
  await assert.rejects(retry(), /queued work or retry/);
  await expectBlocker(/queued work or retry/);
  delete hooks.queue;
  const history = stock.history;
  stock.history = async (id, complete) => {
    if (complete) throw Error("Incomplete stock call history");
    return history(id);
  };
  await expectBlocker(/Incomplete stock call history/);
  stock.history = history;
  hooks.terminals = id => id === "child" ? [{ id: "still-writing", status: "running" }] : [];
  await assert.rejects(retry(), /still-writing/);
  delete hooks.terminals;
  snapshots.value = { ...domainEvidence, full: "changed" };
  await assert.rejects(retry(), /Checkout differs/);
  snapshots.value = domainEvidence;
  store.update(r, record => {
    record.answers = [{ id: "new", question: "Which scope?", evidence: "new owner answer",
      consequence: "review", kind: "routine" as const, planRevision: false, answer: "changed" }];
  });
  await assert.rejects(retry(), /Owner decisions changed/);
  store.update(store.get(r.id), record => { delete record.answers; });
  assert.equal(dispatches.length, 0);
  assert.equal(store.get(r.id).missingExitException, undefined);
  const resumed = await retry();
  assert.equal(store.get(r.id).args.entry, "verify");
  assert.equal(resumed?.missingExitException?.recordedExitCode, null);
  assert.equal(resumed?.missingExitException?.applyFingerprint, domainEvidence.full);
  const audit = resumed?.missingExitException;
  assert.equal(audit?.observations?.commandLine, item.command);
  assert.equal(audit?.observations?.cwd, workspace.checkout);
  assert.match(audit?.limits ?? "", /full process family or the end of write activity/);
  const reloaded = reload();
  assert.deepEqual((await reloaded.status(r.owner, r.id))?.missingExitException, audit);
  assert.equal((await reloaded.status(r.owner, r.id))?.recovery, undefined);
  const replay = await reloaded.resume(r.owner, r.id, true, approval);
  assert.deepEqual(replay?.missingExitException, audit);
  assert.equal(replay?.workflowId, resumed?.workflowId);
  assert.equal(dispatches.length, 1);
  await assert.rejects(api.resume(r.owner, r.id, true, { ...approval, riskAcceptance: "different waiver" }),
    /exact request/);

  const successor = await stock.history(resumed!.workflowId!);
  const nextWorker = "fresh-verifier";
  successor.calls.push({ ...failed, runId: successor.run.id, id: "fresh-call", childThreadId: nextWorker,
    status: "running", error: null });
  workers.set(nextWorker, { callId: "fresh-call", runId: successor.run.id });
  hooks.queue = id => id === "child" ? [{ id: "queued-after-resume" }] : [];
  const begin = { handoff: r.id, attempt: store.get(r.id).args.attempt, phase: "Verify", action: "begin" } as const;
  await assert.rejects(api.phase(nextWorker, begin), /queued work or retry/);
  delete hooks.queue;
  const reserved = store.get(r.id);
  hooks.events = id => id === "child" ? reusedCommand : [];
  await assert.rejects(api.phase(nextWorker, begin), /Archived worker history changed/);
  assert.deepEqual(omitRefusal(store.get(r.id)), omitRefusal(reserved));
  hooks.events = id => id === "child" ? staleEvents.map(event => ({
    ...event,
    data: { ...event.data, item: { ...event.data.item, description: "material event changed in place" } },
  })) : [];
  await assert.rejects(api.phase(nextWorker, begin), /Archived worker history changed/);
  hooks.events = id => id === "child" ? staleEvents : [];
  hooks.environment = () => ({ hostId: "changed after reservation" });
  await assert.rejects(api.phase(nextWorker, begin), /original owner, active BB host and environment/);
  delete hooks.environment;
  snapshots.value = { ...domainEvidence, full: "changed after resume" };
  await assert.rejects(api.phase(nextWorker, begin), /Checkout differs/);
  assert.equal(store.get(r.id).clearance, undefined);
  snapshots.value = domainEvidence;
  const cleared = await api.phase(nextWorker, begin);
  assert.ok("clearance" in cleared && cleared.clearance);

  const skill = cleared.skill!;
  await api.phase(nextWorker, { ...begin, action: "opened" });
  const accepted = await api.phase(nextWorker, { ...begin, action: "result", result: blocked });
  successor.calls[0].result = accepted;
  successor.calls[0].status = successor.run.status = "succeeded";
  successor.run.phase = "Verify";
  const saved = store.get(r.id);
  hooks.events = id => id === "child" ? reusedCommand : [];
  assert.match((await reloaded.status(r.owner, r.id))?.settlement ?? "", /Archived worker history changed/);
  await assert.rejects(reloaded.close(r.owner, r.id), /Archived worker history changed/);
  assert.deepEqual(store.get(r.id), saved);
  hooks.events = id => id === "child" ? staleEvents.map(event => ({
    ...event,
    data: { ...event.data, item: { ...event.data.item, description: "changed after Verify" } },
  })) : [];
  assert.match((await reloaded.status(r.owner, r.id))?.settlement ?? "", /Archived worker history changed/);
  await assert.rejects(reloaded.close(r.owner, r.id), /Archived worker history changed/);
  assert.deepEqual(store.get(r.id), saved);
  hooks.events = id => id === "child" ? staleEvents : [];
  const recorded = store.get(r.id).missingExitException;
  assert.equal((await reloaded.status(r.owner, r.id))?.settlement, undefined);
  assert.deepEqual((await reloaded.resume(r.owner, r.id, true, approval))?.missingExitException, recorded);
  assert.equal((await reloaded.close(r.owner, r.id))?.checkoutReleased, true);
  assert.deepEqual((await reloaded.resume(r.owner, r.id, true, approval))?.missingExitException, recorded);
  assert.equal(dispatches.length, 1);
});

function completeHistory(h: History, id: string, totalCalls = h.calls.length) {
  return readHistory(id, async () => [
    { ...h.run, resultAvailable: h.run.result !== null },
    ...h.calls.map((call, callIndex) => ({ ...call, callIndex, runId: h.run.id, resultAvailable: call.result !== null })),
    { type: "page", runId: h.run.id, cursor: 0, limit: 10, returned: h.calls.length, totalCalls,
      hasMore: false, nextCursor: null },
  ].map(row => JSON.stringify(row)).join("\n"), true);
}

async function resumedCloseFixture(t: TestContext) {
  const f = harness(t);
  const { api, store, hooks, publish, stock, workers, bindFixture } = f;
  const { record } = store.create(target, request);
  const runs: History[] = [];
  for (const name of ["original", "middle", "bound"]) {
    const h = publish(record.id, "Review");
    runs.push(h);
    workers.delete("child");
    const callId = name + "-call", workerId = name + "-worker";
    Object.assign(h.calls[0], { id: callId, childThreadId: workerId });
    workers.set(workerId, { callId, runId: h.run.id, archived: name !== "bound" });
    bindFixture(record.id);
    assert.equal((await api.status(record.owner, record.id))?.workflowId, h.run.id);
    h.run.status = h.calls[0].status = "succeeded";
    h.calls[0].result = blocked;
    h.run.result = { kind: "blocked", prior: blocked };
    if (name !== "bound") {
      const resumed = await api.resume(record.owner, record.id);
      assert.ok(resumed?.workflowId && store.get(resumed.handoff).predecessor === h.run.id);
    }
  }
  const [original, middle, bound] = runs;
  const r = store.get(record.id);
  const read = stock.history;
  const historyById = new Map(runs.map(h => [h.run.id, h]));
  const historyReads: string[] = [];
  stock.history = async (id, complete) => {
    if (!complete) return read(id);
    historyReads.push(id);
    const h = historyById.get(id);
    if (!h) throw Error("history expired");
    return completeHistory(h, id);
  };
  const reject = async (reason: RegExp) => {
    await assert.rejects(api.close(r.owner, r.id), reason);
    assert.deepEqual(store.get(r.id), r);
    await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owning parent/);
  };
  return { ...f, r, original, middle, bound, historyReads, reject };
}

test("close verifies complete terminal history and identity back to the first stock attempt", async t => {
  const { api, stock, r, original, middle, bound, historyReads, reject } = await resumedCloseFixture(t);
  const originalId = original.run.id;
  middle.run.resumedFromRunId = "expired-run";
  await reject(/stock history for expired-run.*history expired/);
  middle.run.resumedFromRunId = originalId;
  const read = stock.history;
  stock.history = async (id, complete) =>
    id === originalId ? completeHistory(original, id, 2) : read(id, complete);
  await reject(new RegExp("Incomplete or conflicting stock history for " + originalId));
  stock.history = read;

  for (const key of ["id", "originThreadId", "projectId", "environmentId"] as const) {
    const saved = original.run[key];
    original.run[key] = "conflicting";
    await reject(new RegExp("(Conflicting identity for predecessor run|Conflicting history header for) " + originalId));
    original.run[key] = saved;
  }
  const args = r.args;
  const saved = original.run.args;
  for (const patch of [
    { handoff: "other" }, { attempt: "" }, { attempt: args.attempt },
    { attempt: (middle.run.args as typeof args).attempt }, { change: "other" }, { entry: "other" },
    ...Object.keys(args.workspace).concat("store").map(key => ({ workspace: { ...args.workspace, [key]: "other" } })),
  ]) {
    original.run.args = { ...saved as typeof args, ...patch };
    await reject(new RegExp("Conflicting identity for predecessor run " + originalId));
  }
  original.run.args = saved;
  original.run.status = "running";
  await reject(new RegExp("Stock run " + originalId + " is running"));
  original.run.status = "succeeded";
  original.calls[0].status = "running";
  await reject(new RegExp("run " + originalId + ".*Call original-call is running"));
  original.calls[0].status = "succeeded";
  original.calls[0].id = middle.calls[0].id;
  await reject(new RegExp("Conflicting stock call middle-call in run " + originalId));
  original.calls[0].id = "original-call";
  for (const ancestor of [original, middle, bound]) {
    original.run.resumedFromRunId = ancestor.run.id;
    await reject(new RegExp("Cycle in stock resume chain at run " + ancestor.run.id));
  }
  original.run.resumedFromRunId = null;
  historyReads.length = 0;
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
  assert.deepEqual(historyReads, [bound.run.id, middle.run.id, originalId]);
});

test("earlier retries and background work, including replaced workers, retain the checkout claim", async t => {
  const { api, reload, store, r, original, middle, hooks, workers, reject } = await resumedCloseFixture(t);
  const originalId = original.run.id, middleId = middle.run.id;
  workers.set("retired-worker", { runId: originalId, callId: "original-call", archived: true });

  hooks.queue = id => id === "original-worker" ? [{ payload: { kind: "retry" } }] : [];
  await reject(new RegExp(originalId + ".*worker original-worker for call original-call.*queued work or retry"));
  delete hooks.queue;
  hooks.listed = id => id === "middle-worker" ? { queuedWork: "waiting" } : {};
  await reject(new RegExp(middleId + ".*Worker middle-worker for call middle-call has queue state waiting"));
  delete hooks.listed;
  hooks.commands = id => id === "retired-worker" ? 1 : 0;
  await reject(new RegExp(originalId + ".*background commands for worker retired-worker in call original-call"));
  delete hooks.commands;

  hooks.thread = id => {
    if (id === "retired-worker") throw Error("worker unavailable");
    return {};
  };
  await reject(new RegExp(originalId + ".*worker retired-worker for call original-call.*unavailable"));
  hooks.thread = id => id === "retired-worker" ? { status: "error", archivedAt: 1 } : {};
  await reject(new RegExp(originalId + ".*worker retired-worker for call original-call.*not settled"));
  delete hooks.thread;
  workers.get("retired-worker")!.callId = "unknown";
  await reject(new RegExp("Missing call unknown for worker retired-worker in run " + originalId));
  workers.get("retired-worker")!.callId = "original-call";
  workers.get("retired-worker")!.runId = "unrelated-run";
  await reject(new RegExp("Conflicting run for worker retired-worker in call original-call.*" + originalId));
  workers.get("retired-worker")!.runId = originalId;
  hooks.listed = id => id === "retired-worker" ? { lifecycleOwnerThreadId: "other-parent" } : {};
  await reject(new RegExp(originalId + ".*Conflicting lifecycle owner for worker retired-worker in call original-call"));
  delete hooks.listed;
  original.calls[0].providerRetryAttempts = 2;
  await reject(new RegExp(originalId + ".*call original-call.*retries 2, identified workers 2"));
  original.calls[0].providerRetryAttempts = 0;
  workers.get("original-worker")!.callId = "";
  await reject(new RegExp("identity for worker original-worker in run " + originalId + " for call original-call"));
  workers.delete("original-worker");
  await reject(new RegExp(originalId + ".*call original-call.*child original-worker"));
  workers.set("original-worker", { runId: originalId, callId: "original-call", archived: true });

  assert.equal((await reload().close(r.owner, r.id)).disposition, "owner-closed");
  hooks.preflight = () => ({ ...workspace, changeDir: "/fixture/openspec/changes/other" });
  const next = await api.start(r.owner, { ...request, change: "other" });
  assert.ok(next?.workflowId && next.handoff !== r.id);
  assert.equal(store.get(next.handoff).workspace.checkout, r.workspace.checkout);
});

test("full pages require a complete membership witness and include archived predecessor replacements", async t => {
  const { api, r, original, hooks, workers, reject } = await resumedCloseFixture(t);
  while (workers.size < 202) workers.set("filler-" + workers.size, { runId: "unrelated", callId: "other" });
  const pages: number[][] = [];
  hooks.page = ({ listed, offset, limit }) => {
    pages.push([offset, limit]);
    return listed.slice(offset, offset + limit);
  };
  assert.equal((await api.status(r.owner, r.id))?.settlement, undefined);
  // Live threads are listed and proven first, then archived ones, whose short page needs an empty page after it.
  assert.deepEqual(pages, [[0, 200], [200, 200], [0, 201], [0, 200], [2, 200]]);
  workers.set("retired-worker", { runId: original.run.id, callId: "original-call", archived: true });
  hooks.commands = id => id === "retired-worker" ? 1 : 0;
  hooks.backgroundTasks = () => ({ backgroundTasks: [{ itemId: "task-1", taskType: "local_bash", description: "Compile predecessor" }] });
  await reject(new RegExp(original.run.id + ".*retired-worker.*original-call.*task-1.*Compile predecessor"));

  // A live thread beyond the first full page is what a truncating route would hide.
  workers.set("filler-extra", { runId: "unrelated", callId: "other" });
  hooks.page = ({ listed, offset, limit }) => offset ? [] : listed.slice(0, limit);
  await reject(/inventory coverage.*membership witness/);
  hooks.page = ({ listed, offset, limit }) => offset ? listed.slice(0, 1) : listed.slice(0, limit);
  await reject(/inventory coverage.*duplicate thread/);
  hooks.page = ({ listed, offset, limit }) => limit === 202
    ? [...listed.slice(1), { ...listed[0], id: "new-member" }]
    : listed.slice(offset, offset + limit);
  await reject(/inventory coverage.*membership witness/);
  hooks.page = ({ listed, offset, limit }) => {
    if (offset) throw Error("page unavailable");
    return listed.slice(0, limit);
  };
  await reject(/inventory coverage.*offset 200.*page unavailable/);
  delete hooks.page;
  delete hooks.commands;
  delete hooks.backgroundTasks;
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
});

for (const action of ["close", "confirm", "release", "resolve"] as const) {
  test(action + " retains ownership with capped inventory or unsettled fresh background evidence", async t => {
    const { api, db, store, r, h, hooks, workers } = closeFixture(t, action === "close" ? "Apply" : "Archive");
    const intent = { id: "intent", destination: "/archive/feature" } as NonNullable<typeof r.intent>;
    if (action !== "close") store.reserve(r, intent, 4321, store.rootGeneration(r));
    const inspection = archiveOutcome(store.get(r.id), "inspection");
    if (action === "resolve") store.finish(store.get(r.id), inspection);
    if (action === "release") store.finish(store.get(r.id), archiveOutcome(store.get(r.id), "success"));
    const held = store.get(r.id);
    hooks.observe = () => action === "resolve" ? inspection : archiveOutcome(held, "success");
    const statusPath = action === "confirm" || action === "release";
    const settle = () => action === "close" ? api.close(r.owner, r.id)
      : statusPath ? api.status(r.owner, r.id)
      : api.resolve(r.owner, r.id, intent.id, inspection.observation);
    const reject = async (reason: RegExp) => {
      if (statusPath) assert.match((await settle())?.settlement ?? "", reason);
      else await assert.rejects(settle, reason);
      assert.deepEqual(store.get(r.id), held);
      assert.equal(db.prepare("SELECT handoff FROM workflow_archive_holds").pluck().get(),
        action === "close" ? undefined : r.id);
      await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owning parent/);
    };
    for (const version of versionRefusals.slice(0, 2)) {
      hooks.version = version.read;
      const expected = new RegExp(version.diagnostic.source + ".*" + r.id + ".*checkout claim at " +
        r.workspace.checkout + (action === "close" ? "" : ".*archive hold " + intent.id + ".*planning root " + r.workspace.planningRoot));
      await reject(expected);
      const report = await api.status(r.owner, r.id);
      assert.match(report?.settlement ?? "", expected);
      assert.equal(report?.workflowId, h.run.id);
      assert.equal(report?.attempt, r.args.attempt);
      assert.deepEqual(report?.outcome, held.outcome);
      if (statusPath) assert.deepEqual(await api.resume(r.owner, r.id), report);
      assert.equal(store.get(r.id).closed, undefined);
    }
    while (workers.size < 201) workers.set("filler-" + workers.size, { runId: "unrelated", callId: "other" });
    const pages: number[][] = [];
    hooks.version = () => "0.51.9";
    hooks.page = ({ listed, limit, offset }) => {
      pages.push([offset, limit]);
      return listed.slice(offset, offset + Math.min(limit, 100));
    };
    // A short first page under a cap is no proof: the page after it must be empty.
    await reject(/inventory coverage.*more threads follow offset 100/);
    assert.deepEqual(pages.splice(0), [[0, 200], [100, 200]]);
    hooks.page = ({ listed, limit, offset }) => {
      pages.push([offset, limit]);
      if (offset) return [];
      return listed.slice(0, Math.min(limit, 200));
    };
    await reject(/inventory coverage.*effective thread list limit is unknown/);
    assert.deepEqual(pages, [[0, 200], [200, 200], [0, 201], [0, 200]]);
    delete hooks.version;
    delete hooks.page;

    // The local workflow starts after inventory. Worker detail still shows idle and zero agents.
    hooks.backgroundTasks = id => ({ backgroundTasks: id === "child" ? [
      { itemId: "local-workflow-1", taskType: "local_workflow", description: "Stage generated files" },
      { itemId: "local-workflow-2", taskType: "local_workflow", description: "Copy fixture evidence" },
    ] : [] });
    const identified = new RegExp(h.run.id + ".*worker child for call call.*local-workflow-1.*Stage generated files.*local-workflow-2.*Copy fixture evidence");
    await reject(identified);
    if (action === "close") assert.match((await api.status(r.owner, r.id))?.settlement ?? "", identified);
    hooks.backgroundTasks = id => {
      if (id === "child") throw Error("stock task list unavailable");
      return { backgroundTasks: [] };
    };
    await reject(/worker child.*Background task coverage unavailable.*stock task list unavailable/);
    delete hooks.backgroundTasks;
    await settle();
    assert.equal(store.get(r.id).closed, true);
    assert.equal(db.prepare("SELECT handoff FROM workflow_archive_holds").pluck().get(), undefined);
  });
}

test("background inventory diagnoses active workers and retains observed activity when details disappear", async t => {
  const { api, store, r, h, hooks } = closeFixture(t);
  for (const [kind, taskType] of [
    ["activeWorkflowCount", "local_workflow"],
    ["activeBackgroundAgentCount", "local_subagent"],
    ["activeBackgroundCommandCount", "local_bash"],
  ]) {
    hooks.listed = id => id === "child" ? { status: "active", activity: {
      activeBackgroundAgentCount: 0, activeBackgroundCommandCount: 0, activeWorkflowCount: 0, [kind]: 1,
    } } : {};
    hooks.backgroundTasks = () => ({ backgroundTasks: [{ itemId: "observed-item", taskType, description: "Refresh results" }] });
    await assert.rejects(api.close(r.owner, r.id), new RegExp(h.run.id + ".*child.*call.*observed-item.*Refresh results"));
    hooks.backgroundTasks = () => ({ backgroundTasks: [] });
    await assert.rejects(api.close(r.owner, r.id), /child.*task details unavailable/);
    hooks.backgroundTasks = () => { throw Error("list failed"); };
    await assert.rejects(api.close(r.owner, r.id), /child.*task details unavailable.*list failed/);
    assert.deepEqual(store.get(r.id), r);
  }
  delete hooks.listed;
  hooks.thread = id => id === "child" ? { status: "active", activeBackgroundAgentCount: 1 } : {};
  hooks.backgroundTasks = () => ({ backgroundTasks: [{ itemId: "agent-item", taskType: "local_agent", description: "Check results" }] });
  await assert.rejects(api.close(r.owner, r.id),
    new RegExp(h.run.id + ".*child.*call.*background agents.*agent-item.*Check results"));
  assert.deepEqual(store.get(r.id), r);
});

test("settlement distinguishes disappearing activity, partial details and newly observed tasks", async t => {
  const { api, db, store, r, h, hooks } = closeFixture(t, "Archive");
  hooks.listed = id => id === "child" ? { activity: {
    activeWorkflowCount: 1, activeBackgroundAgentCount: 3, activeBackgroundCommandCount: 0,
  } } : {};
  hooks.backgroundTasks = () => ({ backgroundTasks: [
    { itemId: "new-command", taskType: "local_bash", description: "New shell command" },
    { itemId: "agent-item", taskType: "local_agent", description: "Check results" },
    { itemId: "subagent-item", taskType: "local_subagent", description: "Review evidence" },
  ] });
  const expected = new RegExp(h.run.id + ".*child.*call.*background agent count 3: " +
    "agent-item \\(Check results\\), subagent-item \\(Review evidence\\), task details unavailable \\(1 missing\\); " +
    ".*active workflow count 1: task details unavailable \\(1 missing\\); " +
    "Additional background tasks observed: new-command \\(New shell command\\)");
  assert.match((await api.status(r.owner, r.id))?.settlement ?? "", expected);

  const intent = { id: "archive-held", destination: "/archive/feature" } as NonNullable<typeof r.intent>;
  store.reserve(r, intent, 4321, store.rootGeneration(r));
  const held = store.get(r.id);
  assert.match((await api.status(r.owner, r.id))?.settlement ?? "", expected);
  assert.deepEqual(store.get(r.id), held);
  assert.equal(db.prepare("SELECT handoff FROM workflow_archive_holds").pluck().get(), r.id);
  await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owning parent/);
});

test("close requires exact binding, complete calls and positive worker and queue evidence", async t => {
  const f = closeFixture(t);
  const { api, r, h, hooks, store } = f;
  const reject = async (reason: RegExp) => {
    await assert.rejects(api.close(r.owner, r.id), reason);
    assert.deepEqual(store.get(r.id), r);
    await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owning parent/);
  };
  const cleanRun = structuredClone(h);
  for (const field of ["originThreadId", "projectId", "environmentId", "sourceHash", "resumedFromRunId", "id"] as const) {
    h.run[field] = "different";
    await reject(/bound attempt/);
    Object.assign(h.run, cleanRun.run);
  }
  h.run.args = { ...r.args, attempt: "different" };
  await reject(/bound attempt/);
  h.run.args = r.args;
  h.run.status = "running";
  await reject(/is running/);
  h.run.status = "succeeded";
  h.calls = [];
  await reject(/recorded call call/);
  h.calls = structuredClone(cleanRun.calls);
  const call = h.calls.at(-1)!;
  call.status = "running";
  await reject(/Call call is running/);
  call.status = "succeeded";
  call.providerRetryAttempts = 1;
  await reject(/every worker or retry of call call/);
  call.providerRetryAttempts = 0;
  call.childThreadId = null;
  await reject(/every worker/);
  call.childThreadId = "child";
  for (const status of ["active", "pending", "starting", "stopping", "error"]) {
    hooks.thread = () => ({ status });
    await reject(/worker child.*not settled/);
    hooks.thread = () => ({ runtime: { displayStatus: status } });
    await reject(/worker child.*not settled/);
  }
  for (const replacement of [{ activeBackgroundAgentCount: 1 }, { runtime: undefined }, { queuedMessageCount: 2 },
  { id: "other" }, { environmentId: "other" }, { projectId: "other" }]) {
    hooks.thread = () => replacement;
    await reject(/worker child/);
  }
  hooks.thread = () => { throw Error("cannot look up worker"); };
  await reject(/worker child.*cannot look up/);
  delete hooks.thread;
  hooks.queue = () => [{ payload: { kind: "retry" } }];
  await reject(/worker child.*queued work or retry/);
  hooks.queue = () => { throw Error("queue unavailable"); };
  await reject(/worker child.*queue unavailable/);
  delete hooks.queue;
  hooks.commands = () => 1;
  await reject(/Unsettled background commands for worker child in call call/);
  delete hooks.commands;
  for (const activeWorkflowCount of [1, undefined]) {
    hooks.listed = id => id === "child" ? {
      activity: { activeBackgroundAgentCount: 0, activeBackgroundCommandCount: 0, activeWorkflowCount },
    } : {};
    await reject(/Worker child for call call has active workflow count/);
  }
  delete hooks.listed;
  // Both workers of a retry are attributable when the clearance names the old worker.
  call.childThreadId = "replacement";
  f.workers.set("replacement", { callId: call.id, runId: h.run.id });
  call.providerRetryAttempts = 1;
  const observed: string[] = [];
  hooks.thread = id => { observed.push(id); return {}; };
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
  assert.deepEqual(observed.sort(), ["child", "replacement", "review-worker", "revise-worker"]);
});

test("close waits for the worker's BB interactions while preserving the unanswered Loop decision", async t => {
  const { api, store, r, hooks } = closeFixture(t);
  store.update(r, row => {
    row.decision = { id: "question", question: "Which authentication method?", evidence: "partial edits",
      consequence: "Select a method", kind: "routine" as const, planRevision: false };
  });
  const before = store.get(r.id);
  const reject = async () => {
    await assert.rejects(api.close(r.owner, r.id), /worker child for call call.*interaction/i);
    assert.deepEqual(store.get(r.id), before);
    await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owning parent/);
  };
  for (const hasPendingInteraction of [true, undefined]) {
    hooks.listed = id => id === "child" ? { hasPendingInteraction } : {};
    await reject();
  }
  delete hooks.listed;
  for (const rows of [[{ status: "pending" }], [{ status: "resolving" }], undefined]) {
    hooks.interactions = id => id === "child" ? rows : [];
    await reject();
  }
  delete hooks.interactions;
  const closed = await api.close(r.owner, r.id);
  assert.equal(closed.disposition, "owner-closed");
  assert.deepEqual(closed.decision, before.decision);
});

test("close probes every reported PID on the pinned host and refuses uncertainty", async t => {
  const { api, store, r, hooks } = closeFixture(t);
  function processes(values: string[]) {
    store.update(store.get(r.id), row => { row.clearance!.processes = values; });
  }
  processes(["unknown child"]);
  await assert.rejects(api.close(r.owner, r.id), /Unparseable.*host.*unknown child/);
  processes(["pid:4321 build"]);
  hooks.processes = () => [4321];
  await assert.rejects(api.close(r.owner, r.id), /settlement on host.*4321/);
  hooks.processes = () => { throw Error("host unreachable"); };
  await assert.rejects(api.close(r.owner, r.id), /4321 on host.*unreachable/);
  assert.equal(store.existing(r.owner, request)?.id, r.id);
  hooks.processes = input => { assert.deepEqual(input, [4321]); return []; };
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
});

test("restart replacement with zero provider retries retains the earlier worker's queue blocker", async t => {
  const { api, store, r, h, hooks, workers } = closeFixture(t);
  h.calls.find(c => c.id === "review")!.childThreadId = "replacement";
  workers.delete("review-worker");
  for (const id of ["earlier", "replacement"])
    workers.set(id, { callId: "review", runId: h.run.id, archived: id === "earlier" });
  hooks.queue = id => id === "earlier" ? [{ kind: "retry" }] : [];
  await assert.rejects(api.close(r.owner, r.id), /worker earlier for call review.*queued work or retry/);
  assert.deepEqual(store.get(r.id), r);
  workers.get("earlier")!.environmentId = "another";
  await assert.rejects(api.close(r.owner, r.id), /Worker earlier for call review.*environment another/);
  assert.deepEqual(store.get(r.id), r);
  workers.get("earlier")!.environmentId = r.environmentId;
  hooks.queue = () => [];
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
});

test("close refuses a missing worker whose clearance was replaced on restart", async t => {
  const { api, store, r, h, workers } = closeFixture(t, "Review");
  h.calls.unshift({ ...h.calls[0], id: "earlier", phase: "Review", childThreadId: "earlier-worker", result: done });
  workers.set("earlier-worker", { callId: "earlier", runId: h.run.id });
  store.update(r, row => {
    row.latest = { ...row.latest!, call: "earlier", child: "earlier-worker", phase: "Review", result: done };
  });
  h.calls[0].result = receiptOf(store.get(r.id));
  h.run.status = h.calls.at(-1)!.status = "running";
  h.calls.at(-1)!.childThreadId = "replacement";
  workers.set("replacement", { callId: "call", runId: h.run.id });
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Review" as const };
  await api.phase("replacement", { ...scope, action: "begin" });
  h.run.result = h.calls.at(-1)!.result = stockPhaseResult(await api.phase("replacement", { ...scope, action: "result", result: blocked }));
  h.run.status = h.calls.at(-1)!.status = "succeeded";
  workers.delete("child");
  await assert.rejects(api.close(r.owner, r.id), /worker child for recorded call call/);
  assert.equal(store.existing(r.owner, request)?.id, r.id);
});

test("close observes quiescence together with the background command count", async t => {
  const { api, store, r, hooks } = closeFixture(t);
  // The former Review worker can launch a command after the list snapshot and go idle before get.
  hooks.listed = id => id === "review-worker" ? { status: "active", runtime: { displayStatus: "active" } } : {};
  await assert.rejects(api.close(r.owner, r.id), /Worker review-worker for call review is not settled/);
  hooks.listed = id => id === "review-worker" ? { queuedWork: "waiting" } : {};
  await assert.rejects(api.close(r.owner, r.id), /Worker review-worker for call review has queue state waiting/);
  delete hooks.listed;
  hooks.commands = id => id === "review-worker" ? 1 : 0;
  await assert.rejects(api.close(r.owner, r.id), /background commands for worker review-worker in call review/);
  assert.deepEqual(store.get(r.id), r);
  delete hooks.commands;
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
});

test("close accounts for all workers even after an unconventional checker verdict", async t => {
  const { api, store, r, h, workers } = closeFixture(t);
  const review = h.calls.find(c => c.id === "review")!;
  review.result = blocked;
  const repair = { ...review, id: "repair", phase: "Revise", result: done, childThreadId: "writer" };
  const correction = { ...review, id: "correction", result: done, childThreadId: "checker" };
  const recheck = { ...review, id: "recheck", result: finding, childThreadId: "rechecker" };
  for (const c of [repair, correction, recheck])
    workers.set(c.childThreadId, { callId: c.id, runId: h.run.id });
  h.calls.splice(-1, 0, repair, correction, recheck);
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
});

test("repeated results cannot erase a previously reported process", async t => {
  const { api, store, r, h, hooks } = closeFixture(t, "Review");
  h.run.status = h.calls.at(-1)!.status = "running";
  const submit = (processes?: string[]) => api.phase("child", {
    action: "result", handoff: r.id, attempt: r.args.attempt, phase: "Review", result: blocked, processes,
  });
  await submit(["pid:4321 build"]);
  await submit(["pid:4567 check"]);
  h.run.result = h.calls.at(-1)!.result = await submit();
  h.run.status = h.calls.at(-1)!.status = "succeeded";
  hooks.processes = pids => { assert.deepEqual(pids, [4321, 4567]); return [4321]; };
  await assert.rejects(api.close(r.owner, r.id), /settlement on host.*4321/);
  assert.equal(store.existing(r.owner, request)?.id, r.id);
  hooks.processes = () => { throw Error("offline"); };
  await assert.rejects(api.close(r.owner, r.id), /4321, 4567 on host.*offline/);
  hooks.processes = () => [];
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
});

test("close accepts terminal repair evidence returned by the stock script", async t => {
  for (const results of [
    [finding, blocked],
    [finding, done, { ...finding, stop: true }],
    [clean, done, finding, done, { ...finding, stop: true }],
  ]) {
    const { api, store, r, h, workers } = closeFixture(t, "Review");
    const { calls, outcome, issued } = await trace(r.args.entry, [...results]);
    const template = h.calls[0];
    workers.clear();
    h.calls = calls.map(({ stage }, index) => {
      const id = "c" + index, childThreadId = "worker-" + index;
      workers.set(childThreadId, { callId: id, runId: h.run.id });
      return { ...template, id, childThreadId, phase: stage, result: issued[index] };
    });
    h.run.phase = h.calls.at(-1)!.phase;
    h.run.result = outcome;
    store.update(r, row => {
      row.clearance = { ...row.clearance!, call: "c0", child: "worker-0" };
      Object.assign(row.writerEvidence!.grants[0], { call: "c0", child: "worker-0" });
      row.latest = { ...row.latest!, call: "c0", child: "worker-0", result: done };
    });
    assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
  }
});

test("close preserves opaque terminal results without reconstructing the verdict", async t => {
  const { api, r, h } = closeFixture(t);
  h.run.result = { arbitrary: "stock result" };
  h.calls.at(-1)!.result = { arbitrary: "call result" };
  const closed = await api.close(r.owner, r.id);
  assert.equal(closed.disposition, "owner-closed");
  assert.deepEqual(closed.ownerClosure?.stockResult, h.run.result);
  assert.deepEqual(closed.ownerClosure?.callResult, h.calls.at(-1)!.result);
});

test("close reconciles retained results for failed and cancelled calls", async t => {
  for (const status of ["failed", "cancelled"]) {
    for (const retained of [blocked, null]) {
      const { api, store, r, h, stock } = closeFixture(t);
      const call = h.calls.at(-1)!;
      h.run.status = call.status = status;
      h.run.error = status === "failed" ? "Worker failed" : "Cancelled";
      h.run.result = null;
      const runWire: Record<string, unknown> = {}, callWire: Record<string, unknown> = {};
      stock.history = async id => readHistory(id, async () => [
        { ...h.run, resultAvailable: false, ...runWire },
        ...h.calls.map((row, callIndex) => ({ ...row, runId: id, callIndex, resultAvailable: row.result !== null,
          ...(row === call && callWire) })),
        { type: "page", runId: id, cursor: 0, limit: 10, returned: h.calls.length, totalCalls: h.calls.length,
          hasMore: false, nextCursor: null },
      ].map(row => JSON.stringify(row)).join("\n"), true);
      for (const [wire, rowId] of [[runWire, h.run.id], [callWire, call.id]] as const) {
        for (const [resultAvailable, result] of [[true, null], [true, undefined], [false, done], [undefined, null]]) {
          Object.assign(wire, { resultAvailable, result });
          await assert.rejects(api.close(r.owner, r.id), new RegExp("result availability for (call|run) " + rowId));
          assert.deepEqual(store.get(r.id), r);
          await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owning parent/);
        }
        delete wire.result;
        delete wire.resultAvailable;
      }
      call.result = retained;
      assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
    }
  }
});

test("an interrupted settled call can preserve an unconventional retained verdict", async t => {
  const { api, store, r, h } = closeFixture(t);
  store.update(r, row => { delete row.latest; });
  const call = h.calls.at(-1)!;
  h.run.status = call.status = "cancelled";
  h.run.error = "Cancelled";
  h.run.result = null;
  call.result = { kind: "blocked", unconventional: true };
  const closed = await api.close(r.owner, r.id);
  assert.equal(closed.disposition, "owner-closed");
  assert.deepEqual(closed.ownerClosure?.callResult, call.result);
});


test("only an owner with a bound handoff can close, while plain stop remains resumable", async t => {
  const { api, store, publish, stock, bindFixture } = harness(t);
  const { record: r } = store.create(target, request);
  const h = publish(r.id, "Review");
  await assert.rejects(api.close(r.owner, r.id), /Unbound submission/);
  assert.equal(store.get(r.id).workflowId, undefined);
  const duplicate = await api.start(r.owner, request);
  assert.equal(duplicate?.submit, false);
  assert.equal(duplicate?.handoff, r.id);
  bindFixture(r.id);
  for (const owner of ["child", "sibling"]) await assert.rejects(api.close(owner, h.run.id), /owning parent/);
  assert.throws(() => store.create({ ...target, owner: "sibling" }, { ...request, change: "other" }), /Checkout .* is claimed/);
  await assert.rejects(api.close(r.owner, h.run.id), /is running/);
  stock.stop = async () => { h.run.status = h.calls.at(-1)!.status = "cancelled"; return {}; };
  await api.stop(r.owner, r.id);
  assert.equal(store.get(r.id).closed, undefined);
  const resumed = await api.resume(r.owner, r.id);
  assert.ok(resumed?.workflowId && store.get(resumed.handoff).predecessor === h.run.id);
  assert.equal(store.get(r.id).workflowId, resumed.workflowId);
});

test("old IDs retain the owner's disposition, blocked phase and evidence across reload and history expiry", async t => {
  for (const phase of ["Apply", "Archive"]) {
    const { api, store, reload, r, h, stock, reads } = closeFixture(t, phase);
    store.update(r, row => {
      if (phase === "Apply") row.decision = { id: "question", question: "Which authentication method?", evidence: "partial edits", consequence: "Select a method", kind: "routine" as const, planRevision: false };
      else {
        row.assessed = { id: "assessment" } as typeof row.assessed;
        row.latest = { ...row.latest!, phase: "Verify", call: "verify", child: "verify-worker", result: clean };
      }
    });
    const original = store.get(r.id);
    const key = phase === "Archive" ? h.run.id : r.id;
    const [closed, simultaneous] = await Promise.all([api.close(r.owner, key), api.close(r.owner, key)]);
    assert.deepEqual(simultaneous, closed);
    // Settlement scans for detached processes and makes no other host call.
    assert.deepEqual(reads.filter(method => method !== "detached"), []);
    assert.deepEqual(store.get(r.id), { ...original, closed: true, closedAt: store.get(r.id).closedAt, ownerClosure: closed.ownerClosure });
    assert.ok(store.get(r.id).closedAt! <= Date.now());
    assert.equal(closed.phase, phase);
    assert.deepEqual(closed.ownerClosure?.callResult, h.calls.find(call => call.id === "call")!.result);
    assert.equal(closed.disposition, "owner-closed");
    assert.equal(closed.stockStatus, "succeeded");
    assert.equal(closed.submit, false);
    const fresh = await api.start(r.owner, { change: "other" });
    assert.ok(fresh?.workflowId && fresh.handoff !== r.id);
    const replacement = store.get(fresh.handoff);
    const saved = store.get(r.id);
    stock.history = async () => { throw Error("history expired"); };
    const reopened = reload();
    for (const method of ["status", "close", "resume"] as const) {
      for (const id of [r.id, h.run.id]) {
        assert.deepEqual(await reopened[method](r.owner, id), { ...closed, stockStatus: "unavailable" });
      }
    }
    const scope = { handoff: r.id, attempt: r.args.attempt, phase: phase as "Apply" | "Archive" };
    for (const action of ["begin", "opened", "result", "authorize"] as const)
      await assert.rejects(reopened.phase("child", { ...scope, action, result: done, pid: 4321 }), /current, bound/);
    assert.throws(() => reopened.answer(r.owner, r.id, r.args.attempt, "question", "late"), /Stale/);
    assert.deepEqual(store.get(r.id), saved);
    assert.deepEqual(store.get(fresh.handoff), replacement);
  }
});

test("resume and close compare against the original attempt in either order", async t => {
  for (const winner of ["resume", "close"]) {
    const { api, store, r, stock, hooks } = closeFixture(t);
    if (winner === "resume") {
      hooks.queue = async () => {
        delete hooks.queue;
        assert.ok((await api.resume(r.owner, r.id))?.workflowId);
        return [];
      };
      await assert.rejects(api.close(r.owner, r.id), /changed concurrently/);
      const current = store.get(r.id);
      assert.equal(current.predecessor, r.workflowId);
      assert.notEqual(current.args.attempt, r.args.attempt);
      assert.equal(current.closed, undefined);
    } else {
      stock.validate = async () => {
        assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
        return { valid: true };
      };
      await assert.rejects(api.resume(r.owner, r.id), /changed concurrently/);
      assert.deepEqual(store.get(r.id).args, r.args);
    }
  }
});

test("authorization and close cannot both win, including a delayed final authorization check", async t => {
  for (const winner of ["authorize", "close"]) {
    const { api, store, r, h, hooks, stock } = closeFixture(t, "Archive");
    store.update(r, row => {
      row.assessed = { id: "intent", destination: "/archive", invocation: ["archive"] } as typeof row.assessed;
      row.verified = verifiedEvidence;
    });
    const input = { handoff: r.id, attempt: r.args.attempt, phase: "Archive" as const, action: "authorize" as const, pid: 4321 };
    const running = structuredClone(h);
    running.run.status = running.calls.at(-1)!.status = "running";
    const history = stock.history;
    if (winner === "authorize") {
      hooks.queue = async () => {
        delete hooks.queue;
        stock.history = async () => running;
        const authorized = await api.phase("child", input);
        assert.ok(authorized && "invocation" in authorized);
        stock.history = history;
        return [];
      };
      hooks.gate = () => true;
      await assert.rejects(api.close(r.owner, r.id), /changed concurrently/);
      assert.equal(store.get(r.id).intent?.id, "intent");
      assert.equal(store.get(r.id).closed, undefined);
    } else {
      // The final live read was already in flight when stock settled.
      stock.history = async () => running;
      hooks.gate = () => {
        stock.history = async () => {
          stock.history = history;
          assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
          return running;
        };
        return true;
      };
      await assert.rejects(api.phase("child", input), /changed concurrently/);
      assert.equal(store.get(r.id).intent, undefined);
      assert.equal(store.get(r.id).closed, true);
    }
  }
});

test("a delayed repeated begin checks the record at the final clearance boundary", async t => {
  const { api, store, r, h, hooks, stock, workers } = closeFixture(t, "Review");
  h.calls.unshift({ ...h.calls[0], id: "earlier", phase: "Review", childThreadId: "earlier-worker", result: done });
  workers.set("earlier-worker", { callId: "earlier", runId: h.run.id });
  store.update(r, row => {
    row.clearance!.opened = true;
    row.latest = { ...row.latest!, call: "earlier", child: "earlier-worker", phase: "Review", result: done };
  });
  h.calls[0].result = receiptOf(store.get(r.id));
  const running = structuredClone(h);
  running.run.status = running.calls.at(-1)!.status = "running";
  const history = stock.history;
  stock.history = async () => running;
  hooks.review = () => {
    stock.history = async () => {
      stock.history = history;
      await api.close(r.owner, r.id);
      return running;
    };
    return { findings: [], requirements: [] };
  };
  await assert.rejects(api.phase("child", { action: "begin", phase: "Review", handoff: r.id, attempt: r.args.attempt }), /changed concurrently/);
  assert.equal(store.get(r.id).closed, true);
});

test("closing a settled peer leaves the shared archive hold intact after reload", async t => {
  const { api, store, db, reload, r, hooks } = closeFixture(t);
  const shared = { ...workspace, checkout: "/peer", changeDir: workspace.changeDir + "-peer" };
  const b = store.create({ ...target, owner: "peer", workspace: shared }, { ...request, change: "peer" }).record;
  store.update(b, row => { row.workflowId = "peer-run"; });
  const intent = { id: "protected", destination: "/archive/peer" } as NonNullable<typeof b.intent>;
  const bound = store.get(b.id);
  store.reserve(bound, intent, 4567, store.rootGeneration(bound));
  const held = store.get(b.id);
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
  hooks.preflight = () => ({ ...workspace, checkout: "/other", planningRoot: "/other", changeDir: "/other/change" });
  const next = await api.start(r.owner, { change: "unrelated" });
  assert.ok(next?.workflowId);
  const reopened = reload();
  assert.equal((await reopened.status(r.owner, r.id))?.disposition, "owner-closed");
  await assert.rejects(reopened.close("peer", b.id), /Inspect unresolved archive intent protected/);
  hooks.preflight = () => ({ ...workspace, changeDir: workspace.changeDir + "-new" });
  hooks.thread = () => ({ originPluginId: null });
  await assert.rejects(reopened.start("fresh", { change: "fresh" }), /Archive intent protected/);
  assert.deepEqual(store.get(b.id), held);
  assert.deepEqual(db.prepare("SELECT handoff,intent FROM workflow_archive_holds").all(), [{ handoff: b.id, intent: "protected" }]);
});

test("childless replays must match a cached prefix from the bound predecessor, including after recovery", async t => {
  for (const recovered of [false, true]) {
    const { api, store, r, h, workers, stock } = closeFixture(t);
    const previous = structuredClone(h);
    previous.run.id = "old-run";
    previous.run.args = { ...r.args, attempt: "old-attempt" };
    previous.run.replaySafetyVersion = h.run.replaySafetyVersion = 1;
    store.update(r, row => { row.predecessor = previous.run.id; });
    h.run.resumedFromRunId = previous.run.id;
    const before = store.get(r.id);
    stock.history = async id => completeHistory(id === previous.run.id ? previous : h, id);
    for (const [index, call] of previous.calls.entries()) {
      call.cacheKey = h.calls[index].cacheKey = "key-" + index;
      call.id = "old-" + call.id;
      call.childThreadId = "old-" + call.childThreadId;
      workers.set(call.childThreadId, { callId: call.id, runId: previous.run.id, archived: true });
    }
    function cache(index: number) {
      const call = h.calls[index];
      workers.delete(call.childThreadId!);
      call.childThreadId = null;
      call.source = "cached";
      call.repairAttempts = 0;
      call.replaySource = recovered ? "same-run" : "resumed-run";
      call.replayedFromCallId = previous.calls[index].id;
    }
    const reject = async (reason: RegExp) => {
      await assert.rejects(api.close(r.owner, r.id), reason);
      assert.deepEqual(store.get(r.id), before);
      await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owning parent/);
    };
    cache(1);
    await reject(/Cached call revise follows live call review/);
    cache(0);
    const [review, revise] = h.calls;
    for (const currentId of [review.id, h.calls.at(-1)!.id]) {
      review.replayedFromCallId = currentId;
      await reject(new RegExp("call review references current-run call " + currentId));
    }
    review.replayedFromCallId = "";
    await reject(/worker or retry of call review/);
    review.replayedFromCallId = "old-revise";
    revise.replayedFromCallId = "old-review";
    await reject(/call review references old-revise.*old-run at index 0 \(old-review\)/);
    review.replayedFromCallId = "old-review";
    await reject(/call revise references old-review.*old-run at index 1/);
    revise.replayedFromCallId = "old-revise";
    for (const attempts of [1, undefined, null, "0"]) {
      review.repairAttempts = attempts;
      await reject(/call review requires zero recorded repairAttempts/);
    }
    review.repairAttempts = 0;

    const origin = previous.calls[1];
    for (const patch of [{ cacheKey: null }, { status: "cancelled" }, { result: clean }, { phase: "Apply" }]) {
      const saved = { ...origin };
      Object.assign(origin, patch);
      await reject(/call revise.*old-run at index 1/);
      Object.assign(origin, saved);
    }
    previous.run.status = "running";
    await reject(/Stock run old-run is running/);
    previous.run.status = "succeeded";
    const boundHistory = stock.history;
    stock.history = async id => {
      if (id === previous.run.id) throw Error("history expired");
      return boundHistory(id);
    };
    await reject(/stock history for old-run.*expired/);
    stock.history = boundHistory;
    assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
  }
});

test("a same-run replay with its local worker must have local execution provenance", async t => {
  const { api, store, r, h } = closeFixture(t);
  const replay = h.calls[0];
  replay.source = "cached";
  replay.replaySource = "same-run";
  h.run.replaySafetyVersion = 1;
  for (const currentId of [replay.id, h.calls.at(-1)!.id]) {
    replay.replayedFromCallId = currentId;
    await assert.rejects(api.close(r.owner, r.id), new RegExp("call review references current-run call " + currentId));
    assert.deepEqual(store.get(r.id), r);
  }
  for (const unknown of ["old-call", "", undefined]) {
    replay.replayedFromCallId = unknown;
    await assert.rejects(api.close(r.owner, r.id), /call review.*local execution/i);
    assert.deepEqual(store.get(r.id), r);
  }
  replay.replayedFromCallId = null;
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
});

test("a terminal run without calls can only have reached its entry phase", async t => {
  for (const [entry, firstPhase] of [["review", "Review"], ["revise", "Revise"]] as const) {
    for (const phase of [null, firstPhase]) {
      const { api, store, publish, workers } = harness(t);
      const { record } = store.create(target, request);
      store.update(record, row => { row.args.entry = entry; });
      const h = publish(record.id, "Archive");
      store.update(store.get(record.id), row => { row.workflowId = h.run.id; });
      const bound = store.get(record.id);
      h.calls = [];
      workers.clear();
      for (const status of ["failed", "cancelled"]) {
        h.run.status = status;
        h.run.error = status === "failed" ? "Dispatch failed" : "Cancelled";
        await assert.rejects(api.close(bound.owner, bound.id), new RegExp("Missing calls.*" + h.run.id + ".*Archive"));
        assert.deepEqual(store.get(bound.id), bound);
      }
      h.run.phase = phase;
      assert.equal((await api.close(bound.owner, bound.id)).disposition, "owner-closed");
    }
  }
});

for (const [status, reason, missing] of [
  ["failed", "Review dispatch failed", "Missing failure evidence"],
  ["cancelled", "Cancelled by owner", "Missing cancellation reason"],
]) {
  test(status + " before the first call needs a reason that survives reload", async t => {
    const { api, store, publish, workers, stock, reload } = harness(t);
    const { record } = store.create(target, request);
    const h = publish(record.id, "Review");
    store.update(record, row => { row.workflowId = h.run.id; });
    const bound = store.get(record.id);
    workers.clear();
    h.run.status = status;
    stock.history = async id => readHistory(id, async () => [
      { ...h.run, result: null, resultAvailable: false },
      { type: "page", runId: id, cursor: 0, limit: 10, returned: 0, totalCalls: 0, hasMore: false, nextCursor: null },
    ].map(row => JSON.stringify(row)).join("\n"), true);
    for (const error of [null, undefined, "", "   "]) {
      h.run.error = error;
      await assert.rejects(api.close(bound.owner, bound.id), new RegExp(missing + " for run " + h.run.id));
      assert.deepEqual(store.get(bound.id), bound);
      await assert.rejects(api.start(bound.owner, { ...request, change: "other" }), /owning parent/);
    }
    h.run.error = reason;
    const open = await api.status(bound.owner, h.run.id);
    assert.equal(open?.runPhase, "Review");
    assert.equal(open?.stockError, reason);
    assert.equal(open?.failedDispatch, status === "failed" ? true : undefined);
    assert.equal(open?.callId, undefined);
    assert.equal(open?.callResult, undefined);
    assert.equal(store.get(bound.id).closed, undefined);
    assert.equal((await api.close(bound.owner, bound.id)).disposition, "owner-closed");
    stock.history = async () => { throw Error("history expired"); };
    const report = await reload().status(bound.owner, h.run.id);
    assert.equal(report?.stockStatus, "unavailable");
    assert.equal(report?.phase, "Review");
    assert.equal(report?.ownerClosure?.callId, null);
    assert.equal(report?.ownerClosure?.stockError, h.run.error);
  });
}

test("stock failure details survive history expiry, while missing history before close preserves the claim", async t => {
  const { api, store, r, h, stock } = closeFixture(t, "Verify");
  const history = stock.history;
  stock.history = async () => { throw Error("history expired"); };
  await assert.rejects(api.close(r.owner, r.id), /Cannot verify stock history.*expired/);
  assert.deepEqual(store.get(r.id), r);
  stock.history = history;
  h.run.status = h.calls.at(-1)!.status = "failed";
  h.run.result = h.calls.at(-1)!.result = null;
  h.run.error = "Workflow failed";
  h.calls.at(-1)!.error = "Worker output lost";
  const open = await api.status(r.owner, r.id);
  assert.equal(open?.disposition, "pending");
  assert.equal(open?.runPhase, "Verify");
  assert.equal(open?.stockError, "Workflow failed");
  assert.equal(open?.callId, "call");
  assert.equal(open?.callPhase, "Verify");
  assert.equal(open?.callChild, "child");
  assert.equal(open?.callError, "Worker output lost");
  assert.equal(open?.failedDispatch, undefined);
  const { ownerClosure } = await api.close(r.owner, r.id);
  stock.history = async () => { throw Error("history expired"); };
  const status = await api.status(r.owner, r.id);
  assert.equal(status?.stockStatus, "unavailable");
  assert.equal(status?.ownerClosure?.stockError, "Workflow failed");
  assert.equal(status?.ownerClosure?.callError, "Worker output lost");
  assert.deepEqual(status?.ownerClosure, ownerClosure);
  assert.deepEqual(status?.latest, r.latest);
});

test("failure entering Archive preserves its run error and the last Verify call after reload", async t => {
  const { api, store, reload, stock, r, h } = closeFixture(t, "Verify");
  h.run.phase = "Archive";
  h.run.status = "failed";
  h.run.result = null;
  h.run.error = "Archive dispatch failed";
  h.calls.at(-1)!.result = clean;
  store.update(r, row => { row.latest!.result = clean; });
  const open = await api.status(r.owner, h.run.id);
  assert.equal(open?.disposition, "pending");
  assert.equal(open?.runPhase, "Archive");
  assert.equal(open?.stockError, "Archive dispatch failed");
  assert.equal(open?.runResult, null);
  assert.equal(open?.failedDispatch, true);
  assert.equal(open?.callId, "call");
  assert.equal(open?.callPhase, "Verify");
  assert.equal(open?.callChild, "child");
  assert.deepEqual(open?.callResult, clean);
  const history = stock.history;
  stock.history = async (id, complete) => {
    if (complete) throw Error("history coverage unavailable");
    return history(id);
  };
  assert.equal((await api.status(r.owner, h.run.id))?.failedDispatch, undefined);
  stock.history = history;
  await api.close(r.owner, r.id);
  stock.history = async () => { throw Error("history expired"); };
  const report = await reload().status(r.owner, h.run.id);
  assert.equal(report?.stockStatus, "unavailable");
  assert.equal(report?.phase, "Archive");
  assert.equal(report?.stockResult, null);
  assert.equal(report?.ownerClosure?.stockError, "Archive dispatch failed");
  assert.equal(report?.ownerClosure?.callId, "call");
  assert.equal(report?.ownerClosure?.callPhase, "Verify");
  assert.equal(report?.ownerClosure?.child, "child");
  assert.deepEqual(report?.ownerClosure?.callResult, clean);
});

test("a stale worker result cannot replace the original evidence after close", async t => {
  const { api, store, r, h, stock } = closeFixture(t, "Review");
  const history = stock.history;
  const running = structuredClone(h);
  running.run.status = running.calls.at(-1)!.status = "running";
  let reads = 0;
  stock.history = async () => {
    if (++reads === 2) {
      stock.history = history;
      await api.close(r.owner, r.id);
    }
    return running;
  };
  await assert.rejects(api.phase("child", { handoff: r.id, attempt: r.args.attempt, phase: "Review", action: "result", result: clean }), /changed concurrently/);
  assert.equal(store.get(r.id).closed, true);
  assert.deepEqual(store.get(r.id).latest, r.latest);
});

test("independent connections classify an uncommitted checkout claim before one dispatch", async t => {
  const temporary = mkdtempSync(join(tmpdir(), "loop-claims-"));
  const temp = realpathSync(temporary);
  let contender: Worker | undefined;
  const file = join(temp, "loop.db");
  const db = new Database(file);
  const a = harness(t, db);
  const b = harness(t, new Database(file));
  t.after(async () => {
    await contender?.terminate();
    rmSync(temporary, { recursive: true, force: true });
  });
  db.pragma("journal_mode = WAL");

  const checkout = join(temp, "checkout");
  const alias = join(temp, "alias");
  const linked = join(temp, "linked");
  mkdirSync(checkout);
  await command("git", ["init", "--quiet"], checkout);
  await command("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "commit", "--allow-empty", "-qm", "fixture"], checkout);
  await command("git", ["worktree", "add", "--detach", linked], checkout);
  symlinkSync(checkout, alias, "junction");
  for (const root of [checkout, linked]) {
    mkdirSync(join(root, "openspec", "changes"), { recursive: true });
    mkdirSync(join(root, "openspec", "specs"));
    writeFileSync(join(root, "openspec", "config.yaml"), "schema: spec-driven\n");
  }

  const signals = new Int32Array(new SharedArrayBuffer(3 * Int32Array.BYTES_PER_ELEMENT));
  a.hooks.environmentPath = () => checkout;
  a.hooks.intake = async ({ identify, ...input }) => {
    const workspace = await resolveWorkspace(input, undefined, undefined, undefined, identify);
    if (!identify)
      assert.notEqual(Atomics.wait(signals, 0, 0, 15000), "timed-out", "contender must finish admission");
    return { workspace, ...(!identify && { handoff: target.admitted }) };
  };
  db.function("hold_reservation", () => {
    Atomics.store(signals, 1, 1);
    Atomics.notify(signals, 1);
    assert.notEqual(Atomics.wait(signals, 2, 0, 15000), "timed-out", "contender must enter SQLite");
  });
  db.exec(`CREATE TEMP TRIGGER hold_reservation AFTER INSERT ON workflow_handoffs
    BEGIN SELECT hold_reservation(); END`);

  contender = new Worker(new URL("./fixtures/checkout-contender.ts", import.meta.url), {
    workerData: { file, alias, signals },
  });
  const contention = new Promise<{ error?: string; dispatches: number }>((resolve, reject) => {
    contender!.once("message", resolve);
    contender!.once("error", reject);
    contender!.once("exit", code => reject(new Error("Contender exited without a result: " + code)));
  });
  const [winner, loser] = await Promise.all([a.api.start("parent", { ...request, checkout }), contention]);
  assert.ok(winner?.workflowId);
  assert.equal(loser.dispatches, 0);
  assert.equal(a.dispatches.length, 1);
  assert.equal(a.store.rows().length, 1);
  assert.ok(loser.error?.includes(
    "Checkout " + checkout + " is claimed by " + winner.handoff + ", owning parent parent." +
    " In that parent, run bb openspec-loop status " + winner.handoff + " --json.",
  ), "Expected the owning checkout refusal, received " + loser.error);

  b.hooks.environmentPath = () => linked;
  b.hooks.intake = async ({ identify, ...input }) => ({
    workspace: await resolveWorkspace(input, undefined, undefined, undefined, identify),
    ...(!identify && { handoff: target.admitted }),
  });
  for (const fixture of [a, b]) fixture.hooks.preflight = input => resolveWorkspace(input);
  const next = await b.api.start("sibling", { ...request, checkout: linked });
  assert.ok(next?.workflowId);
  for (const [fixture, id, root] of [[a, winner.handoff, checkout], [b, next.handoff, linked]] as const) {
    fixture.publish(id, "Revise");
    const result = await fixture.api.phase("child", {
      handoff: id, attempt: fixture.store.get(id).args.attempt, phase: "Revise", action: "begin", roots: [root],
    });
    assert.ok("clearance" in result && result.clearance);
    assert.equal(fixture.store.get(id).writerEvidence?.grants.length, 1);
  }
});

test("admission failure uses only the failing host resolution's claim keys", async t => {
  const { api, store, hooks, dispatches } = harness(t);
  const initial = { ...workspace, planningRoot: "/store-a", changeDir: "/store-a/change" };
  const remapped = { ...workspace, planningRoot: "/store-b", changeDir: "/store-b/change" };
  for (const failingPass of ["initial intake", "last re-resolution"]) {
    const diagnostic = "Native plan failed during " + failingPass;
    const input = { ...request, store: "store" };
    let other: ReturnType<typeof store.get> | undefined;
    hooks.intake = ({ identify }) => {
      if (identify) return { workspace: initial };
      other = store.create({ ...target, owner: "peer", workspace: { ...remapped, checkout: "/linked" } }, request).record;
      return { error: diagnostic, keys: remapped };
    };
    await assert.rejects(api.start("parent", input), /Active change \/store-b\/change.*owning parent peer/);
    assert.ok(other);
    store.abandon(other.id, other.owner, other.args.attempt);
    hooks.intake = ({ identify }) => identify ? { workspace: initial } : { error: diagnostic, keys: remapped };
    await assert.rejects(api.start("parent", input), new RegExp(diagnostic));
  }
  assert.equal(dispatches.length, 0);
});

test("lost acknowledgement never binds a hint and exact abandonment fences a delayed launch", async t => {
  const { api, store, stock, publish, dispatches, reload } = harness(t);
  const launch = stock.launch;
  const paused = gate();
  const entered = gate();
  stock.launch = async (...args) => { entered.open(); await paused.wait; return launch(...args); };
  const original = api.start(target.owner, request);
  await entered.wait;
  const r = store.rows()[0];
  const pending = await api.start(r.owner, request);
  assert.equal(pending?.handoff, r.id);
  assert.match(pending?.submissionBlocker ?? "", /retention coverage/);
  await assert.rejects(api.close("sibling", r.id, r.args.attempt), /owning parent/);
  await assert.rejects(api.close(r.owner, r.id, "wrong"), /exact handoff and attempt/);
  await assert.rejects(api.close(r.owner, "unknown", r.args.attempt), /Unknown Loop handoff/);
  const closed = await api.close(r.owner, r.id, r.args.attempt);
  assert.equal(closed.disposition, "owner-closed");
  assert.match(closed.ownerClosure?.reason ?? "", /outcome unknown/);
  stock.launch = launch;
  const fresh = await api.start(r.owner, { ...request, change: "other" });
  assert.ok(fresh?.workflowId);
  const expected = store.get(fresh.handoff);
  paused.open();
  assert.equal((await original)?.disposition, "owner-closed");
  assert.equal(dispatches.length, 2);
  assert.equal(store.get(r.id).workflowId, undefined);
  assert.equal((await reload().status(r.owner, r.id, "stock-" + r.args.attempt))?.disposition, "owner-closed");
  for (const action of ["begin", "result", "authorize"] as const) {
    await assert.rejects(api.phase("child", { handoff: r.id, attempt: r.args.attempt, phase: "Archive", action, pid: 4321 }),
      /Wait read-only/);
  }
  assert.throws(() => store.release(store.get(r.id)), /No open confirmed archive/);
  assert.deepEqual(store.get(fresh.handoff), expected);

  publish(fresh.handoff, "Review");
  await assert.rejects(api.close(r.owner, fresh.handoff, expected.args.attempt), /initial unbound/);
});

test("a failed history read preserves the acknowledged run ID across a duplicate start", async t => {
  const { api, stock, reload, dispatches } = harness(t);
  stock.history = async () => { throw Error("history offline"); };
  const pending = await api.start(target.owner, request);
  assert.ok(pending);
  assert.equal(pending.workflowId, undefined);
  assert.equal(pending.submissionDiagnostic, `Cannot verify acknowledged stock run stock-${pending.attempt}: Error: history offline`);
  const retry = await reload().start(target.owner, request);
  assert.equal(retry?.handoff, pending.handoff);
  assert.equal(retry?.workflowId, undefined);
  assert.equal(retry?.submissionDiagnostic, pending.submissionDiagnostic);
  assert.equal(dispatches.length, 1);
});

test("lost or mismatched stock responses remain pending across reload and history hints", async t => {
  for (const mode of ["before launch", "after acceptance", "wrong environment"]) {
    const { api, stock, store, reload, dispatches } = harness(t);
    const launch = stock.launch;
    const history = stock.history;
    stock.launch = async (...args) => {
      if (mode === "before launch") throw Error(mode);
      const ack = await launch(...args);
      if (mode === "after acceptance") throw Error(mode);
      stock.history = async (...input) => {
        const original = await history(...input);
        return { ...original, run: { ...original.run, environmentId: "moved" } };
      };
      return ack;
    };
    const pending = await api.start("parent", request);
    assert.ok(pending);
    assert.match(pending.submissionDiagnostic ?? "", /before launch|after acceptance|observed moved/);
    assert.equal(pending.workflowId, undefined);
    for (const hint of [undefined, "missing", "stock-" + pending.attempt]) {
      const status = await reload().status("parent", pending.handoff, hint);
      assert.equal(status?.workflowId, undefined);
      assert.match(status?.submissionBlocker ?? "", /retention coverage/);
    }
    assert.equal((await reload().start("parent", request))?.handoff, pending.handoff);
    assert.equal(dispatches.length, mode === "before launch" ? 0 : 1);
    assert.equal(store.get(pending.handoff).closed, undefined);
  }
});

function archiveOutcome(r: ReturnType<ReturnType<typeof openHandoffs>["get"]>, kind: "success" | "inspection") {
  return {
    kind, change: r.request.change, intentId: r.intent?.id ?? "intent", checks: ["verified"],
    active: r.workspace.changeDir, archive: "/archive/feature", specRoot: "/specs",
    differences: kind === "success" ? [] : ["Verified implementation changed"],
    lastAction: "authorized", gitStatus: [], observation: "disk-" + kind,
  };
}

test("Archive helper failure remains execution evidence through settled closeout", async t => {
  for (const move of ["before intent", "incomplete", "completed"] as const) {
    await t.test(move, async t => {
      const { api, store, r, h, hooks, dispatches } = closeFixture(t, "Archive");
      const intent = { id: "intent", destination: "/archive/feature", invocation: ["archive", request.change] } as NonNullable<typeof r.intent>;
      store.update(r, row => { row.assessed = intent; row.verified = verifiedEvidence; });
      h.run.status = h.calls.at(-1)!.status = "running";
      const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Archive" as const };
      const hold = () => store.archiveHold(r.hostId, r.workspace.planningRoot);
      let nativeInvocations = 0;
      hooks.gate = () => true;
      if (move !== "before intent") {
        await api.phase("child", { ...scope, action: "authorize", pid: 4321 });
        nativeInvocations++;
      }
      const failure = { kind: "blocked", checks: [], findings: [],
        evidence: "Archive helper exit code 37\nexact helper failure: " + move + "\n  second line  \n" };
      assert.deepEqual(await trace("reconcile", [failure]).then(run => run.outcome), failure);
      const call = h.calls.at(-1)!;
      call.result = h.run.result = failure;
      call.status = h.run.status = "succeeded";
      let observations = 0;
      hooks.observe = () => {
        observations++;
        return archiveOutcome(store.get(r.id), move === "completed" ? "success" : "inspection");
      };
      if (move !== "before intent") hooks.processes = () => [4321];
      const pending = (await api.status(r.owner, r.id))!;
      assert.equal(pending.disposition, "pending");
      assert.equal(pending.checkoutReleased, false);
      assert.equal(pending.callPhase, "Archive");
      assert.deepEqual(pending.callResult, failure);
      assert.equal(hold()?.handoff, move === "before intent" ? undefined : r.id);
      assert.equal(observations, 0);
      await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /claimed by/);

      if (move !== "before intent") {
        delete hooks.processes;
        const recovered = (await api.resume(r.owner, r.id))!;
        assert.equal(recovered.disposition, move === "completed" ? "confirmed-archive" : "inspection");
        assert.equal(recovered.checkoutReleased, move === "completed");
        assert.equal(recovered.stockStatus, "succeeded");
        assert.equal(recovered.callPhase, "Archive");
        assert.deepEqual(recovered.callResult, failure);
        assert.equal(hold()?.handoff, move === "completed" ? undefined : r.id);
        assert.equal(observations, 1);
        assert.equal(nativeInvocations, 1);
      }
      assert.equal(dispatches.length, 0);
    });
  }
});

test("Archive diagnostics cannot confirm across foreground turns or terminal stock with a live writer", async t => {
  const { api, store, r, h, hooks } = closeFixture(t, "Archive");
  const intent = { id: "intent", destination: "/archive/feature" } as NonNullable<typeof r.intent>;
  store.reserve(r, intent, 4321, store.rootGeneration(r));
  const held = store.get(r.id);
  h.run.status = h.calls.at(-1)!.status = "running";
  const observer = { handoff: r.id, attempt: r.args.attempt, phase: "Archive" as const, action: "observe" as const };
  const observations: true[] = [];
  hooks.observe = async () => {
    observations.push(true);
    return archiveOutcome(held, "success");
  };
  // A corrective turn can replace the observing turn without changing the stock call or child.
  const turns = await Promise.all([api.phase("child", observer), api.phase("child", observer)]);
  for (const result of turns) {
    assert.ok(result && "workflowResult" in result);
    assert.equal((result.workflowResult as { kind?: string } | undefined)?.kind, "awaiting-writer-settlement");
    assert.deepEqual(store.get(r.id), held);
  }
  assert.deepEqual(observations, []);
  hooks.thread = id => id === "child" ? { status: "active", runtime: { displayStatus: "active" } } : {};
  assert.match((await api.status(r.owner, r.id))?.settlement ?? "", /Stock run .* is running/);
  const reported = turns[0];
  assert.ok(reported && "workflowResult" in reported);
  assert.equal((reported.workflowResult as { kind?: string } | undefined)?.kind, "awaiting-writer-settlement");
  h.run.result = h.calls.at(-1)!.result = reported.workflowResult;
  h.run.status = h.calls.at(-1)!.status = "succeeded";
  hooks.listed = hooks.thread;
  hooks.processes = () => [];
  const active = await api.status(r.owner, r.id);
  assert.equal(active?.disposition, "pending");
  assert.equal(active?.stockStatus, "succeeded");
  assert.deepEqual(active?.callResult, reported.workflowResult);
  assert.equal(active?.checkoutReleased, false);
  assert.match(active?.settlement ?? "", /Worker child for call call is not settled \(active\/active\)/);
  assert.equal(store.archiveHold(r.hostId, r.workspace.planningRoot)?.handoff, r.id);
  assert.deepEqual(store.get(r.id), held);
  assert.deepEqual(observations, []);
  delete hooks.listed;
  delete hooks.thread;
  hooks.terminals = thread => thread === "child" ? [{ id: "live-foreground", status: "running" }] : [];
  assert.match((await api.status(r.owner, r.id))?.settlement ?? "", /live-foreground/);
  assert.deepEqual(store.get(r.id), held);
  delete hooks.terminals;
  let testedDurability = false;
  hooks.queue = () => {
    if (store.get(r.id).outcome && !testedDurability) {
      testedDurability = true;
      return [{ id: "reporting-tail" }];
    }
    return [];
  };
  const pendingRelease = await api.status(r.owner, r.id);
  assert.equal(pendingRelease?.disposition, "confirmed-archive");
  assert.equal(pendingRelease?.stockStatus, "succeeded");
  assert.equal(pendingRelease?.checkoutReleased, false);
  assert.match(pendingRelease?.settlement ?? "", /queued/i);
  assert.deepEqual(pendingRelease?.outcome, store.get(r.id).outcome);
  assert.equal(store.archiveHold(r.hostId, r.workspace.planningRoot)?.handoff, r.id);
  await assert.rejects(api.start(r.owner, { ...request, change: "fresh" }), /claimed by/);
  assert.equal(store.get(r.id).closed, undefined);
  assert.equal(testedDurability, true);
  await assert.rejects(api.phase("child", observer), /Wait read-only/);
  const released = await api.status(r.owner, r.id);
  assert.equal(released?.disposition, "confirmed-archive");
  assert.equal(released?.checkoutReleased, true);
  assert.equal(released?.settlement, undefined);
  assert.deepEqual(released?.outcome, pendingRelease?.outcome);
  assert.equal(store.archiveHold(r.hostId, r.workspace.planningRoot), undefined);
  assert.equal(store.get(r.id).closed, true);
  assert.deepEqual(observations, [true]);
  assert.ok((await api.start(r.owner, { ...request, change: "fresh" }))?.workflowId);
});

test("owner resume keeps both claims while an earlier writer is active and inspects a fresh discrepancy", async t => {
  const { api, db, store, r, original, bound, hooks, stock, dispatches } = await resumedCloseFixture(t);
  const intent = { id: "intent", destination: "/archive/feature" } as NonNullable<typeof r.intent>;
  const dispatchCount = dispatches.length;
  stock.validate = async () => { throw Error("Archive recovery should not validate a new run"); };
  hooks.nativeSkill = () => { throw Error("Archive recovery should not select phase skills"); };
  hooks.gate = () => { throw Error("Archive recovery should not authorize an invocation"); };
  store.update(r, row => {
    row.writerEvidence!.grants.push({
      run: original.run.id,
      attempt: (original.run.args as Submission).attempt,
      call: original.calls[0].id,
      child: "original-worker",
      phase: "Review",
    });
  });
  store.reserve(store.get(r.id), intent, 4321, store.rootGeneration(r));
  const temp = mkdtempSync(join(tmpdir(), "loop-settlement-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const verifiedFile = join(temp, "verified.ts");
  writeFileSync(verifiedFile, "verified");
  let commandSettled = false;
  hooks.events = thread => {
    if (thread !== "original-worker") return [];
    const start = { threadId: thread, seq: 1, type: "item/started", scope: { kind: "turn", turnId: "spawn-turn" },
      data: { providerThreadId: thread + "-session", item: { id: "build", type: "commandExecution", status: "pending" } } };
    return commandSettled ? [start, { ...start, seq: 2, type: "item/completed",
      data: { ...start.data, item: { ...start.data.item, status: "completed", exitCode: 0 } } }] : [start];
  };

  bound.run.phase = bound.calls[0].phase = "Archive";
  bound.run.status = bound.calls[0].status = "running";
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Archive" as const };
  const granted = await api.phase("bound-worker", { ...scope, action: "begin" });
  assert.deepEqual(granted && "nextAction" in granted && granted.nextAction,
    { kind: "observe", instruction: "Call openspec_loop_phase observe." });
  const held = store.get(r.id);
  const observations: string[] = [];
  hooks.observe = () => {
    const kind = readFileSync(verifiedFile, "utf8") === "verified" ? "success" : "inspection";
    observations.push(kind);
    return archiveOutcome(held, kind);
  };
  await assert.rejects(api.phase("bound-worker", { ...scope, action: "authorize", pid: 4322 }), /read-only observation/);
  const reported = await api.phase("bound-worker", { ...scope, action: "observe" });
  assert.ok(reported && "workflowResult" in reported);
  assert.equal((reported.workflowResult as { kind?: string } | undefined)?.kind, "awaiting-writer-settlement");
  bound.run.status = bound.calls[0].status = "succeeded";

  const pending = await api.resume(r.owner, r.id);
  assert.match(pending?.settlement ?? "", new RegExp(original.run.id + ".*build"));
  assert.deepEqual(await api.status(r.owner, r.id), pending);
  assert.deepEqual(store.get(r.id), held);
  const holder = () => db.prepare("SELECT handoff FROM workflow_archive_holds").pluck().get();
  assert.equal(holder(), r.id);

  writeFileSync(verifiedFile, "written by earlier command");
  commandSettled = true;
  const inspection = await api.resume(r.owner, r.id);
  assert.equal(inspection?.disposition, "inspection");
  assert.equal(inspection?.checkoutReleased, false);
  assert.equal(inspection?.stockStatus, "succeeded");
  assert.equal(inspection?.inspectionReason, "Verified implementation changed");
  assert.deepEqual(inspection?.inspection?.differences, ["Verified implementation changed"]);
  assert.deepEqual(await api.status(r.owner, r.id), inspection);
  assert.deepEqual(observations, ["inspection", "inspection"]);
  assert.equal(store.get(r.id).closed, undefined);
  assert.equal(store.get(r.id).outcome, undefined);
  assert.equal(holder(), r.id);
  await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /claimed by/);
  assert.equal(dispatches.length, dispatchCount);
});

for (const itemType of ["toolCall", "fileChange"] as const) {
  test(`an interrupted ${itemType} blocks close, fresh archive confirmation and inspected resolution`, async t => {
    for (const action of ["close", "confirm", "resolve"] as const) {
      await t.test(action, async t => {
        const { api, db, store, r, hooks } = closeFixture(t, action === "close" ? "Apply" : "Archive");
        const intent = { id: "intent", destination: "/archive/feature" } as NonNullable<typeof r.intent>;
        if (action !== "close") store.reserve(r, intent, 4321, store.rootGeneration(r));
        const inspection = archiveOutcome(store.get(r.id), "inspection");
        if (action === "resolve") store.finish(store.get(r.id), inspection);
        const held = store.get(r.id);
        const observe = () => action === "resolve" ? inspection : archiveOutcome(held, "success");
        let observations = 0;
        hooks.observe = () => { observations++; return observe(); };
        const start = {
          threadId: "child", seq: 1, type: "item/started", scope: { kind: "turn", turnId: "spawn-turn" },
          data: { providerThreadId: "child-session", item: { id: "write-operation", type: itemType, status: "pending" } },
        };
        const completion = {
          ...start, seq: 2, type: "item/completed",
          data: { ...start.data, item: { ...start.data.item, status: "interrupted" } },
        };
        const finished = {
          ...completion, seq: 3,
          data: { ...start.data, item: { ...start.data.item, status: "completed" } },
        };
        const events = [start, completion, { ...finished, scope: { kind: "turn", turnId: "different-turn" } }];
        hooks.events = id => id === "child" ? events : [];
        const settle = () => action === "close" ? api.close(r.owner, r.id)
          : action === "confirm" ? api.status(r.owner, r.id)
          : api.resolve(r.owner, r.id, intent.id, inspection.observation);

        if (action === "confirm") assert.match((await settle())?.settlement ?? "", /Unsettled foreground.*write-operation/);
        else await assert.rejects(settle, /Unsettled foreground.*write-operation/);
        assert.deepEqual(store.get(r.id), held);
        assert.equal(db.prepare("SELECT handoff FROM workflow_archive_holds").pluck().get(),
          action === "close" ? undefined : r.id);
        assert.equal(observations, 0);

        events.splice(2, 1, finished);
        await settle();
        assert.ok(store.get(r.id).closed);
        assert.equal(db.prepare("SELECT handoff FROM workflow_archive_holds").pluck().get(), undefined);
        assert.equal(observations, action === "close" ? 0 : 1);
      });
    }
  });
}

test("inspected resolution is exact and cannot overwrite a concurrent archive confirmation", async t => {
  const { api, db, store, r, hooks } = closeFixture(t, "Archive");
  const intent = { id: "intent", destination: "/archive/feature" } as NonNullable<typeof r.intent>;
  store.reserve(r, intent, 4321, store.rootGeneration(r));
  const held = store.get(r.id);
  const inspection = archiveOutcome(held, "inspection");
  const inspected = store.finish(held, inspection);
  const generation = store.rootGeneration(held);
  hooks.observe = () => {
    store.finish(inspected, archiveOutcome(held, "success"));
    return inspection;
  };
  await assert.rejects(api.resolve(r.owner, r.id, intent.id, inspection.observation), /changed concurrently/);
  hooks.observe = () => inspection;
  const confirmed = store.get(r.id);
  await assert.rejects(api.resolve(r.owner, r.id, intent.id, inspection.observation), /open and unconfirmed/);
  assert.deepEqual(store.get(r.id), confirmed);
  assert.equal(store.rootGeneration(held), generation);
  assert.equal(db.prepare("SELECT handoff FROM workflow_archive_holds").pluck().get(), r.id);
  assert.equal((await api.status(r.owner, r.id))?.disposition, "confirmed-archive");
  await assert.rejects(api.resolve(r.owner, r.id, intent.id, inspection.observation), /open and unconfirmed/);
});

test("abandonment refuses saved execution evidence and uncertain resume attempts", async t => {
  const { api, store, stock, r, h } = closeFixture(t);
  stock.launch = async () => { throw Error("Lost resume acknowledgement"); };
  const pending = await api.resume(r.owner, r.id);
  assert.notEqual(pending?.attempt, r.args.attempt);
  assert.match(pending?.submissionBlocker ?? "", /retention coverage/);
  const resumed = store.get(r.id);
  assert.equal(resumed.predecessor, h.run.id);
  await assert.rejects(api.close(r.owner, r.id, resumed.args.attempt), /initial unbound/);
  assert.deepEqual(store.get(r.id), resumed);
  assert.equal((await api.resume(r.owner, r.id))?.attempt, resumed.args.attempt);

  const initial = store.create({
    ...target, owner: "another-parent", workspace: { ...workspace, checkout: "/linked", changeDir: "/linked/change" },
  }, request).record;
  store.update(initial, row => { row.started = true; });
  await assert.rejects(api.close(initial.owner, initial.id, initial.args.attempt), /without execution evidence/);
});

test("prepared replay keeps exact options after failed admission and later plan changes", async t => {
  const { api, hooks, dispatches, store, preferences } = harness(t);
  const input = { ...request, checkout: "/alias", store: "selected" };
  const pause = gate();
  const entered = gate();
  hooks.intake = async ({ identify }) => {
    if (!identify) {
      entered.open();
      await pause.wait;
      return { error: "The winner revised the plan during admission", keys: workspace };
    }
    return { workspace };
  };
  const slow = api.start(target.owner, input);
  await entered.wait;
  delete hooks.intake;
  const override = { provider: "claude-code", model: "fixture", reasoningLevel: "medium" };
  await preferences.savePreferences({ projectId: null, phases: ["Verify"], selection: override });
  const winner = await api.start(target.owner, input);
  assert.ok(winner?.workflowId);
  pause.open();
  assert.deepEqual(await slow, winner);
  hooks.intake = () => { throw Error("Revised active plan no longer meets initial admission"); };
  assert.equal((await api.start(target.owner, input))?.workflowId, winner.workflowId);
  for (const changed of [{ checkout: "/fixture" }, { store: "new" }])
    await assert.rejects(api.start(target.owner, { ...input, ...changed }), /owning parent/);
  assert.deepEqual(store.get(winner.handoff).request, input);
  assert.equal(dispatches.length, 1);
  assert.deepEqual(dispatches[0].phaseModels?.Verify, override);
});

test("concurrent explicit checkout aliases share the original pending and bound Git worktree receipt", { timeout: 30_000 }, async t => {
  const { api, hooks, dispatches, stock, store } = harness(t);
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "loop-alias-")));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const repo = join(temp, "repo");
  const checkout = join(temp, "worktree");
  const alias = join(temp, "alias");
  mkdirSync(repo);
  await command("git", ["init", "--quiet"], repo);
  await command("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "commit", "--allow-empty", "-qm", "fixture"], repo);
  await command("git", ["worktree", "add", "--detach", checkout], repo);
  mkdirSync(join(checkout, "openspec", "changes"), { recursive: true });
  mkdirSync(join(checkout, "openspec", "specs"));
  symlinkSync(checkout, alias, "junction");

  const aliasEntered = gate(), admitAlias = gate(), firstDispatch = gate(), bind = gate();
  const launch = stock.launch;
  stock.launch = async (...args) => { firstDispatch.open(); await bind.wait; return launch(...args); };
  hooks.environmentPath = () => checkout;
  hooks.intake = async ({ identify, ...input }) => {
    const workspace = await resolveWorkspace(input, undefined, undefined, undefined, identify);
    if (!identify && input.checkout === alias) {
      aliasEntered.open();
      await admitAlias.wait;
    }
    return { workspace, ...(!identify && { handoff: target.admitted }) };
  };
  const original = { ...request, checkout };
  const aliased = { ...request, checkout: alias };
  const slow = api.start(target.owner, aliased);
  await aliasEntered.wait;
  const starting = api.start(target.owner, original);
  await firstDispatch.wait;
  try {
    const pending = store.rows()[0];
    admitAlias.open();
    assert.deepEqual(await slow, await api.status(target.owner, pending.id));
    for (const version of versionRefusals.slice(0, 2)) {
      hooks.version = version.read;
      const expected = await api.status(target.owner, pending.id);
      assert.deepEqual(await api.start(target.owner, aliased), expected);
      assert.deepEqual(await api.start(target.owner, original), expected);
      assert.deepEqual(await api.resume(target.owner, pending.id), expected);
      assert.equal(expected?.attempt, pending.args.attempt);
      assert.equal(expected?.stockStatus, "submission-pending");
    }
    assert.equal(dispatches.length, 0);
  } finally { bind.open(); }
  const receipt = await starting;
  assert.ok(receipt?.workflowId);
  for (const version of versionRefusals.slice(0, 2)) {
    hooks.version = version.read;
    assert.deepEqual(await api.start(target.owner, aliased), receipt);
    assert.deepEqual(await api.start(target.owner, original), receipt);
    assert.deepEqual(await api.status(target.owner, receipt.handoff), receipt);
  }
  assert.equal(dispatches.length, 1);
  assert.equal(store.rows().length, 1);
  assert.deepEqual(store.get(receipt.handoff).request, original);
});

test("checkout alias replay requires successful complete identity on the pinned host", async t => {
  const { api, hooks, store, dispatches } = harness(t);
  const original = { ...request, checkout: workspace.checkout };
  const aliased = { ...request, checkout: "/alias" };
  const receipt = (await api.start(target.owner, original))!;
  const deny = () => assert.rejects(api.start(target.owner, aliased), /Parent parent.*is claimed.*owning parent/);
  await assert.rejects(api.start("sibling", aliased), /Checkout .*is claimed.*owning parent/);
  await assert.rejects(api.start(target.owner, request), /owning parent/);
  await assert.rejects(api.start(target.owner, { ...aliased, store: "changed" }), /owning parent/);
  hooks.environment = () => ({ hostId: "different-host" });
  await deny();
  delete hooks.environment;
  for (const observed of [
    { ...workspace, checkout: "/different-checkout" },
    { ...workspace, planningRoot: "/different-root" },
    { ...workspace, changeDir: "/different-change" },
    { ...workspace, store: "different-store" },
    { checkout: workspace.checkout },
  ]) {
    hooks.intake = () => ({ workspace: observed });
    await deny();
  }
  for (const keys of [{ checkout: workspace.checkout }, workspace]) {
    hooks.intake = () => ({ error: "Identity failed", keys });
    await deny();
    await assert.rejects(api.start("sibling", aliased), /Checkout .*is claimed.*owning parent/);
  }
  hooks.intake = () => { throw Error("Host disconnected"); };
  await deny();
  assert.deepEqual(await api.start(target.owner, original), receipt);
  assert.equal(dispatches.length, 1);
  assert.equal(store.rows().length, 1);
});

test("a claim won during the version lookup can replay through its checkout alias", async t => {
  const { api, hooks, store, dispatches } = harness(t);
  const reading = gate(), release = gate();
  hooks.version = async () => { reading.open(); await release.wait; return "0.52.0"; };
  const waiting = api.start(target.owner, { ...request, checkout: "/alias" });
  await reading.wait;
  delete hooks.version;
  try {
    const winner = await api.start(target.owner, { ...request, checkout: workspace.checkout });
    release.open();
    assert.deepEqual(await waiting, winner);
    assert.equal(dispatches.length, 1);
    assert.equal(store.rows().length, 1);
  } finally { release.open(); }
});

test("late trusted rejection cannot restore over a changed resume reservation", async t => {
  const { api, store, stock, r, h } = closeFixture(t);
  const entered = gate();
  const pause = gate();
  stock.launch = async (_script, _args, predecessor) => {
    assert.equal(predecessor, h.run.id);
    entered.open();
    await pause.wait;
    return { rejectedResume: "bb workflows failed: Cannot resume workflow run " + predecessor + " from a different environment or folder" };
  };
  const resumed = api.resume(r.owner, r.id);
  await entered.wait;
  const pending = store.get(r.id);
  store.submission(pending, row => { row.submissionDiagnostic = "Concurrent exact-attempt observation"; });
  const expected = store.get(r.id);
  pause.open();
  assert.equal((await resumed)?.attempt, pending.args.attempt);
  assert.deepEqual(store.get(r.id), expected);
  assert.equal(expected.workflowId, undefined);
});

for (const version of versionRefusals.slice(0, 2)) {
  test("a dispatch-time " + version.label + " BB version leaves the moved-environment rejection pending", async t => {
    const { api, store, stock, hooks, r, h, db } = closeFixture(t);
    const rejection = "bb workflows failed: Cannot resume workflow run " + h.run.id + " from a different environment or folder";
    let launches = 0;
    stock.launch = async (_script, _args, predecessor) => {
      launches++;
      assert.equal(predecessor, h.run.id);
      hooks.version = version.read;
      // Exercise reporting a persisted hold independently of resume eligibility.
      db.prepare("INSERT INTO workflow_archive_holds VALUES (?,?,?,?)")
        .run(r.hostId, r.workspace.planningRoot, r.id, "existing-hold");
      return { rejectedResume: rejection };
    };
    const status = await api.resume(r.owner, r.id);
    assert.equal(launches, 1);
    assert.notEqual(status?.attempt, r.args.attempt);
    assert.equal(status?.workflowId, undefined);
    assert.equal(status?.stockStatus, "submission-pending");
    assert.equal(status?.rejectedResume, undefined);
    const diagnostic = status?.submissionDiagnostic ?? "";
    assert.ok(diagnostic.includes(rejection));
    assert.match(diagnostic, version.diagnostic);
    assert.ok(diagnostic.includes("Handoff " + r.id + " retains the checkout claim at " + r.workspace.checkout));
    assert.ok(diagnostic.includes("archive hold existing-hold at planning root " + r.workspace.planningRoot));
    const pending = store.get(r.id);
    assert.equal(pending.predecessor, h.run.id);
    assert.deepEqual(pending.latest, r.latest);
    assert.deepEqual(pending.writerEvidence, r.writerEvidence);
    assert.equal(store.archiveHold(r.hostId, r.workspace.planningRoot)?.handoff, r.id);
    await assert.rejects(api.start("sibling", request), /Checkout .*is claimed/);
    assert.deepEqual(await api.resume(r.owner, r.id), status);
    assert.equal(launches, 1);
  });
}

test("the submission gate refuses fresh starts and submitting resumes before admission or scope decisions", async t => {
  const { api, dispatches, hooks, r, store, stock, reads, snapshots } = closeFixture(t, "Review");
  store.update(r, row => {
    row.started = true;
    row.reviewed = domainEvidence;
    row.autoRevisions = 2;
  });
  const saved = store.get(r.id);
  snapshots.value = { ...domainEvidence, meaning: "changed scope" };
  const call = loopCommand(api);
  const ctx = { threadId: r.owner } as Parameters<typeof call>[1];
  const freshCtx = { ...ctx, threadId: "sibling" };
  const freshWorkspace = { checkout: "/linked", planningRoot: "/linked", changeDir: "/linked/next" };
  const validate = stock.validate;
  stock.validate = async () => assert.fail("Version refusal must precede validation");
  hooks.intake = ({ identify }) => {
    assert.equal(identify, true, "Version refusal must precede mutable admission");
    return { workspace: freshWorkspace };
  };
  for (const version of versionRefusals) {
    hooks.version = version.read;
    const fresh = await call(["start", "next", "--json"], freshCtx);
    const resume = await call(["resume", r.id, "--json"], ctx);
    for (const response of [fresh, resume]) {
      assert.equal(response.exitCode, 1);
      assert.deepEqual(JSON.parse(response.stdout!), { error: response.stderr });
      assert.match(response.stderr!, version.diagnostic);
    }
    assert.match(fresh.stderr!, /This request acquired no reservation/);
    assert.ok(resume.stderr!.includes("Handoff " + r.id + " retains the checkout claim at " + r.workspace.checkout));
    assert.deepEqual(store.rows(), [saved]);
    assert.equal(dispatches.length, 0);
    assert.ok(!reads.includes("identity") && !reads.includes("snapshot"));
  }
  delete hooks.version;
  stock.validate = validate;
  await assert.rejects(api.resume(r.owner, r.id), /Answer the pending owner decision.*changed scope/);
  const decision = store.get(r.id).decision!;
  assert.equal(decision.planRevision, true);
  api.answer(r.owner, r.id, r.args.attempt, decision.id, "Reconcile the approved scope");
  const resumed = await api.resume(r.owner, r.id);
  assert.ok(resumed?.workflowId);
  assert.notEqual(resumed.attempt, r.args.attempt);
  assert.equal(dispatches.length, 1);
});

test("an unsupported host OpenSpec refuses fresh starts and resumes before any mutation", async t => {
  const { api, dispatches, hooks, r, store, reads } = closeFixture(t, "Review");
  store.update(r, row => { row.started = true; row.reviewed = domainEvidence; });
  const saved = store.get(r.id);
  const claims = JSON.stringify(store.rows());
  const call = loopCommand(api);
  const ctx = { threadId: r.owner } as Parameters<typeof call>[1];
  const guidance = "Cannot use openspec at /host/bin/openspec: it reports version 2.2.9. Install it with `curl -fsSL https://openspec.dev/cli/install.sh | sh`.";
  hooks.openspec = () => { throw new Error(guidance); };
  hooks.intake = ({ identify }) => {
    assert.equal(identify, true, "Refusal must precede admission");
    return { workspace: { checkout: "/linked", planningRoot: "/linked", changeDir: "/linked/next" } };
  };
  for (const [argv, caller] of [[["start", "next", "--json"], { ...ctx, threadId: "sibling" }], [["resume", r.id, "--json"], ctx]] as const) {
    reads.length = 0;
    const response = await call([...argv], caller);
    assert.equal(response.exitCode, 1);
    assert.match(response.stderr!, /install\.sh/);
    assert.match(response.stderr!, /2\.2\.9/);
    assert.deepEqual(store.rows(), [saved]);
    assert.equal(JSON.stringify(store.rows()), claims, "the saved handoff and its claims are byte-identical");
    assert.equal(dispatches.length, 0);
    assert.ok(!reads.some(method => ["identity", "snapshot", "review", "prepare"].includes(method)), reads.join());
  }
  delete hooks.openspec;
  const resumed = await api.resume(r.owner, r.id);
  assert.ok(resumed?.workflowId, "a supported CLI proceeds");
});

test("a closed handoff retains the saved receipt and closure on version-blocked status and resume", async t => {
  const { api, hooks, r, h, stock, dispatches } = closeFixture(t);
  const closed = await api.close(r.owner, r.id);
  stock.history = async () => { throw Error("History unavailable"); };
  let versionReads = 0;
  for (const version of versionRefusals.slice(0, 2)) {
    hooks.version = () => { versionReads++; return version.read(); };
    const status = await api.status(r.owner, h.run.id);
    assert.deepEqual(await api.resume(r.owner, r.id), status, version.label);
    assert.equal(status?.stockStatus, "unavailable");
    assert.equal(status?.workflowId, closed.workflowId);
    assert.equal(status?.attempt, closed.attempt);
    assert.deepEqual(status?.ownerClosure, closed.ownerClosure);
  }
  assert.equal(versionReads, 0);
  assert.equal(dispatches.length, 0);
});

test("returning to a previously cleared worker preserves its earlier process reports", async t => {
  const { api, store, r, h, workers, hooks } = closeFixture(t, "Review");
  h.run.status = h.calls.at(-1)!.status = "running";
  const call = h.calls.at(-1)!;
  h.calls = [call];
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Review" as const };
  const submit = (process: string) => api.phase("child", { ...scope, action: "result", result: blocked, processes: [process] });
  await submit("pid:4321 build");
  call.childThreadId = "replacement";
  workers.set("replacement", { callId: call.id, runId: h.run.id });
  await api.phase("replacement", { ...scope, action: "begin" });
  call.childThreadId = "child";
  await api.phase("child", { ...scope, action: "begin" });
  call.result = await submit("pid:4567 check");
  assert.deepEqual(store.get(r.id).writerEvidence?.grants.find(w => w.child === "child")?.processes,
    ["pid:4321 build", "pid:4567 check"]);
  call.status = h.run.status = "succeeded";
  hooks.processes = () => [4321];
  await assert.rejects(api.close(r.owner, r.id), /requires settlement.*4321/);
});

test("settlement rechecks terminal inventory after the final background read with a stable event tail", async t => {
  const { api, store, r, h, hooks, workers, snapshots, dispatches } = closeFixture(t);
  store.update(r, row => { row.reviewed = domainEvidence; row.started = true; });
  const held = store.get(r.id);
  snapshots.value = { ...domainEvidence, meaning: "drift" };
  workers.get("child")!.archived = true;
  for (const diagnostic of ["late-terminal", "Terminal session inventory unavailable"]) {
    for (const settle of [api.resume, api.close]) {
      let terminalReads = 0;
      let finalBackgroundRead = false;
      let historyRechecked = false;
      const retained = lifecycleEvents("child");
      hooks.backgroundTasks = id => {
        if (id === "child" && terminalReads === 1) finalBackgroundRead = true;
        return { backgroundTasks: [] };
      };
      hooks.lifecycle = id => {
        if (id !== "child") return;
        if (finalBackgroundRead) historyRechecked = true;
        return retained;
      };
      hooks.terminalInventory = id => {
        if (id !== "child" || ++terminalReads === 1) return { sessions: [] };
        assert.ok(historyRechecked);
        return diagnostic === "late-terminal" ? { sessions: [{ id: "late-terminal", status: "running" }] } : {};
      };
      await assert.rejects(() => settle(r.owner, r.id), new RegExp(h.run.id + ".*worker child for call call.*" + diagnostic));
      assert.equal(terminalReads, 2);
      assert.deepEqual(store.get(r.id), held);
      assert.equal(dispatches.length, 0);
      await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owning parent/);
    }
  }
});

for (const action of ["resume", "close"] as const) {
  test(action + " accepts retained sparse history only with exact acceptance and settled operations", async t => {
    const { api, store, r, h, hooks, snapshots, dispatches } = closeFixture(t);
    store.update(r, row => { row.reviewed = domainEvidence; row.started = true; });
    const held = store.get(r.id);
    snapshots.value = { ...domainEvidence, meaning: "drift" };
    const [requestEvent, start, accepted, outcome] = lifecycleEvents("child");
    const item = { id: "settled-command", type: "commandExecution" };
    const rows = [
      requestEvent, start, accepted,
      { ...start, id: "command-start", seq: 4, type: "item/started",
        data: { ...start.data, item: { ...item, status: "pending" } } },
      // The pinned stock policy prunes output at sequence 5.
      { ...start, id: "command-end", seq: 6, type: "item/completed",
        data: { ...start.data, item: { ...item, status: "completed", exitCode: 0 } } },
      { ...outcome, seq: 7 },
    ];
    hooks.lifecycle = id => id === "child" ? rows.filter(event => event !== accepted) : undefined;
    await assert.rejects(() => api[action](r.owner, r.id),
      new RegExp(h.run.id + ".*worker child for call call.*Missing accepted request for turn spawn-turn"));
    assert.deepEqual(store.get(r.id), held);
    assert.equal(dispatches.length, 0);
    await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owning parent/);
    hooks.lifecycle = id => id === "child" ? rows : undefined;
    snapshots.value = domainEvidence;
    const settled = await api[action](r.owner, r.id);
    if (action === "resume") {
      assert.notEqual(settled?.workflowId, h.run.id);
      assert.equal(dispatches.length, 1);
    } else {
      assert.equal(settled?.disposition, "owner-closed");
      assert.equal(settled?.checkoutReleased, true);
      assert.equal(dispatches.length, 0);
    }
  });
}

test("resume holds the handoff and accepted evidence before resolving drift or dispatching", async t => {
  const { api, store, r, h, hooks, snapshots, dispatches, workers } = closeFixture(t);
  store.update(r, row => {
    row.reviewed = domainEvidence;
    row.started = true;
    row.autoRevisions = 2;
  });
  const held = store.get(r.id);
  snapshots.value = { ...domainEvidence, meaning: "drift" };
  const attached = h.calls.at(-1)!;
  const prefix = h.run.id + ".*" + attached.id;
  const reject = async (reason: string) => {
    const diagnostic = new RegExp(prefix + ".*" + reason + "|" + h.run.id + ".*child.*" + attached.id + ".*" + reason);
    await assert.rejects(api.resume(r.owner, r.id), diagnostic);
    await assert.rejects(api.close(r.owner, r.id), diagnostic);
    assert.deepEqual(store.get(r.id), held);
    assert.equal(dispatches.length, 0);
    await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owning parent/);
  };
  hooks.queue = id => id === "child" ? [{ id: "queued" }] : [];
  await reject("queued work");
  let queueReads = 0;
  hooks.queue = id => id === "child" && ++queueReads % 2 === 0 ? [{ id: "late-queued" }] : [];
  await reject("appeared during the worker recheck");
  delete hooks.queue;
  hooks.backgroundTasks = id => ({ backgroundTasks: id === "child"
    ? [{ itemId: "late-task", taskType: "local_bash", description: "Late task" }] : [] });
  await reject("late-task");
  delete hooks.backgroundTasks;

  const original = lifecycleEvents("child", "spawn", "failed");
  const later = lifecycleEvents("child", "no-op", "completed", original.length);
  let rows: { seq: number }[] = [...original, ...later];
  hooks.lifecycle = id => id === "child" ? rows : undefined;
  const task = { id: "after-task-read", type: "backgroundTask", description: "Late shell",
    taskType: "local_bash", status: "pending", taskStatus: "running" };
  const backgroundStart = {
    threadId: "child", seq: 9, type: "item/started", scope: { kind: "thread" }, data: { item: task },
  };
  hooks.backgroundTasks = id => {
    if (id === "child" && rows.length === 8) rows = [...rows, backgroundStart];
    return { backgroundTasks: [] };
  };
  await reject("after-task-read");
  delete hooks.backgroundTasks;
  hooks.retryDecision = () => ({ requestId: "spawn", decision: { kind: "decline" } });
  rows = [...original.slice(0, -1), ...later].map((event, index) => ({ ...event, seq: index + 1 }));
  await reject("terminal outcome for turn spawn-turn");
  rows = [...original, { ...original.at(-1)!, data: { ...original.at(-1)!.data, status: "completed" } }, ...later]
    .map((event, index) => ({ ...event, seq: index + 1 }));
  await reject("conflicting terminal outcome for turn spawn-turn");
  rows = later.map((event, index) => ({ ...event, seq: index + 1 }));
  await reject("Workflows spawn dispatch");
  rows = [...original, ...later];
  hooks.retryDecision = () => ({ requestId: "older", decision: { kind: "decline" } });
  await reject("automatic retry for failed request spawn");
  hooks.retryDecision = () => ({ requestId: "spawn", decision: { kind: "decline" } });
  await reject("restart continuation");

  attached.repairAttempts = 1;
  await reject("corrective send coverage");
  rows = [...original, ...later.map(event => ({ ...event, seq: event.seq + 1 }))];
  await reject("corrective send coverage");
  const rewrite = { seq: 5, threadId: "child", type: "system/operation", scope: { kind: "thread" },
    data: { operation: "edit_message" } };
  rows = [...original, rewrite, ...later.map(event => ({ ...event, seq: event.seq + 1 }))];
  await reject("history was rewritten");
  rows = [...original, ...later];
  workers.get("child")!.archived = true;
  attached.repairAttempts = 0;
  await assert.rejects(api.resume(r.owner, r.id), /Answer the pending owner decision.*observed drift/);
  assert.ok(store.get(r.id).decision?.planRevision);
  assert.equal(dispatches.length, 0);
});

test("bound ancestry, replaced workers and their processes all fence ordinary resume", async t => {
  const { api, store, r, bound, original, middle, workers, hooks, snapshots, dispatches } = await resumedCloseFixture(t);
  store.update(r, row => {
    row.reviewed = domainEvidence;
    row.started = true;
  });
  snapshots.value = { ...domainEvidence, meaning: "drift" };
  const count = dispatches.length;
  const verifyRefusal = async (reason: RegExp) => {
    const before = store.get(r.id);
    await assert.rejects(api.resume(r.owner, r.id), reason);
    assert.deepEqual(store.get(r.id), before);
    assert.equal(dispatches.length, count);
  };
  bound.run.resumedFromRunId = original.run.id;
  await verifyRefusal(/Conflicting predecessor for bound run/);
  bound.run.resumedFromRunId = middle.run.id;
  middle.run.resumedFromRunId = "unavailable";
  await verifyRefusal(/stock history for unavailable/);
  middle.run.resumedFromRunId = original.run.id;
  workers.set("retired", { runId: original.run.id, callId: "original-call", archived: true });
  hooks.terminals = id => id === "retired" ? [{ id: "shell", status: "running" }] : [];
  const worker = new RegExp(original.run.id + ".*retired.*original-call.*terminal command shell");
  await verifyRefusal(worker);
  delete hooks.terminals;
  hooks.events = id => id === "retired" ? [{
    threadId: id, seq: 1, type: "item/started", scope: { kind: "turn", turnId: "spawn-turn" },
    data: { providerThreadId: id + "-session", item: { id: "older-operation", type: "commandExecution", status: "pending" } },
  }] : [];
  await verifyRefusal(new RegExp(original.run.id + ".*retired.*original-call.*older-operation"));
  delete hooks.events;
  store.update(store.get(r.id), row => row.writerEvidence!.grants.push({
    run: original.run.id, call: "original-call", child: "retired", phase: "Review",
    attempt: (original.run.args as Submission).attempt, processes: ["pid:7654 work"],
  }));
  const process = new RegExp(original.run.id + ".*original-call.*retired");
  hooks.processes = () => [7654];
  await verifyRefusal(process);
  hooks.processes = () => { throw Error("process probe unavailable"); };
  await verifyRefusal(process);
  delete hooks.processes;
  hooks.lifecycle = id => id === "retired" ? [] : undefined;
  await verifyRefusal(new RegExp(original.run.id + ".*retired.*original-call.*spawn dispatch"));
  const earlier = lifecycleEvents("retired");
  hooks.lifecycle = id => id === "retired" ? [
    ...earlier.slice(0, -1), ...lifecycleEvents(id, "no-op", "completed", earlier.length - 1),
  ] : undefined;
  await verifyRefusal(new RegExp(original.run.id + ".*retired.*original-call.*terminal outcome for turn spawn-turn"));
  delete hooks.lifecycle;
  snapshots.value = domainEvidence;
  const resumed = await api.resume(r.owner, r.id);
  assert.ok(resumed?.workflowId);
  assert.equal(dispatches.length, count + 1);
});

test("failed-call reports identify a unique provider turn and preserve exact stock errors", async t => {
  const { api, r, h, hooks, workers } = closeFixture(t, "Verify");
  h.run.status = "failed";
  h.run.error = "Stock run failed";
  const call = h.calls.at(-1)!;
  Object.assign(call, { status: "failed", error: "Worker failure", result: null, startedAt: 1, lastActivityAt: 1, finishedAt: 10 });
  const providerFailure = (requestId: string, cause: string, offset: number) => {
    const events = lifecycleEvents("child", requestId, "failed", offset);
    const outcome = events.at(-1)!;
    const diagnostics = [
      { ...outcome, type: "provider/error", id: requestId + "-provider", data: { providerThreadId: "child-session", detail: cause } },
      { ...outcome, type: "system/error", id: requestId + "-stock", data: { message: "Worker failure" } },
      outcome,
    ];
    return [...events.slice(0, -1), ...diagnostics].map((event, index) =>
      ({ ...event, seq: offset + index + 1, createdAt: offset + index + 1 }));
  };
  const first = providerFailure("spawn", "Original provider error", 0);
  let rows = first;
  hooks.lifecycle = id => id === "child" ? rows : undefined;
  let status = (await api.status(r.owner, r.id))!;
  assert.equal(status.stockError, h.run.error);
  assert.equal(status.callError, call.error);
  assert.equal(status.providerCause, "Original provider error");
  await assert.rejects(api.resume(r.owner, r.id), /Stock run error: Stock run failed\nStock call error: Worker failure\nProvider cause: Original provider error/);
  const retry = providerFailure("retry", "Retry provider error", 10);
  Object.assign(retry[0].data, { retryOfRequestId: "spawn", retryAttempt: 2 });
  rows = [...first, ...retry].map((event, index) => ({ ...event, seq: index + 1 }));
  Object.assign(call, { finishedAt: 20, lastActivityAt: 8 });
  status = (await api.status(r.owner, r.id))!;
  assert.equal(status.providerCause, "Retry provider error");
  for (const attempt of [4, 1]) {
    Object.assign(retry[0].data, { retryAttempt: attempt });
    status = (await api.status(r.owner, r.id))!;
    assert.equal(status.providerCause, undefined);
    assert.equal(status.stockError, h.run.error);
    assert.equal(status.callError, call.error);
  }
  Object.assign(retry[0].data, { retryAttempt: 2 });
  Object.assign(call, { lastActivityAt: 1 });
  status = (await api.status(r.owner, r.id))!;
  assert.equal(status.providerCause, undefined);
  assert.equal(status.stockError, h.run.error);
  assert.equal(status.callError, call.error);
  const later = providerFailure("unrelated", "Unrelated provider error", 25);
  rows = [...first, ...later].map((event, index) => ({ ...event, seq: index + 1 }));
  assert.equal((await api.status(r.owner, r.id))!.providerCause, "Original provider error");
  rows = later;
  assert.equal((await api.status(r.owner, r.id))!.providerCause, undefined);
  workers.get("child")!.runId = "different-run";
  rows = first;
  assert.equal((await api.status(r.owner, r.id))!.providerCause, undefined);
});

test("repair ordinals and exact retries have independent stock dispatch evidence", async t => {
  const { api, store, r, h, hooks, workers, dispatches } = closeFixture(t);
  const call = h.calls.at(-1)!;
  const assertHeld = async (reason: RegExp) => {
    await assert.rejects(api.resume(r.owner, r.id), reason);
    await assert.rejects(api.close(r.owner, r.id), reason);
    assert.deepEqual(store.get(r.id), r);
    assert.equal(dispatches.length, 0);
  };
  workers.get("child")!.archived = true;
  const correction = (ordinal: number, offset: number) => {
    const rows = lifecycleEvents("child", "correction-" + ordinal, "completed", offset);
    Object.assign(rows[0].data, { originPluginId: "workflows", input: [{
      type: "text", text: "Structured result missing or invalid (bad output). Call bb_workflow_result with one value matching the required schema. Corrective turn " + ordinal + " of 2.",
    }] });
    return rows;
  };
  const root = lifecycleEvents("child");
  const noOp = lifecycleEvents("child", "no-op", "completed", 4);
  let rows: { seq: number }[] = [...root, ...noOp];
  hooks.lifecycle = id => id === "child" ? rows : undefined;
  const successfulCall = { ...call };
  Object.assign(call, { status: "succeeded", repairAttempts: 1, startedAt: 1, lastActivityAt: 4, finishedAt: 4,
    result: { accepted: true } });
  root.at(-1)!.createdAt = 5;
  rows = root;
  assert.equal((await api.status(r.owner, r.id))?.settlement, undefined);
  call.finishedAt = 5;
  await assertHeld(/child.*Unresolved corrective send coverage for repair count 1/);
  Object.assign(call, successfulCall);
  rows = [...root, ...noOp];
  Object.assign(call, { status: "failed", repairAttempts: 3, error: "Structured output failed after 2 corrective retries: bad output" });
  await assertHeld(/child.*Unresolved corrective send coverage for repair count 3/);
  rows = [...root, ...correction(1, 4), ...correction(2, 8)];
  assert.equal((await api.status(r.owner, r.id))?.settlement, undefined);
  call.repairAttempts = 0;
  const retry = lifecycleEvents("child", "retry", "completed", 4);
  Object.assign(retry[0].data, { retryOfRequestId: "spawn", retryAttempt: 2 });
  rows = [...lifecycleEvents("child", "spawn", "failed"), ...retry];
  assert.equal(call.providerRetryAttempts, 0);
  assert.equal((await api.status(r.owner, r.id))?.settlement, undefined);
  rows = [...rows.slice(0, 4), ...noOp];
  hooks.retryDecision = () => ({ requestId: "spawn", decision: { kind: "retry" } });
  await assertHeld(/child.*Unresolved automatic retry for failed request spawn/);

  const rejected = [
    root[0], { ...root[0], seq: 2, id: "rejected", type: "client/turn/rejected", data: {
      requestId: "spawn", reason: "refused", message: "Denied before starting a turn",
    } },
  ];
  rows = rejected;
  hooks.retryDecision = () => ({ requestId: "spawn", decision: { kind: "decline" } });
  assert.equal((await api.close(r.owner, r.id)).checkoutReleased, true);
});

test("restart work can be outstanding after a successful turn with no provider retry", async t => {
  const { api, store, r, h, hooks, snapshots, dispatches } = closeFixture(t);
  store.update(r, row => {
    row.reviewed = domainEvidence;
    row.started = true;
  });
  const held = store.get(r.id);
  snapshots.value = { ...domainEvidence, meaning: "drift" };
  hooks.retryDecision = () => assert.fail("This completed request has no provider-retry decision");
  hooks.lifecycle = id => id === "child" ? [
    ...lifecycleEvents(id),
    { threadId: id, seq: 5, id: "owner-stopped", type: "item/backgroundTask/completed",
      scope: { kind: "thread" }, data: { item: { ownerStopped: true, taskStatus: "stopped" } } },
  ] : undefined;
  const diagnostic = new RegExp(h.run.id + ".*child.*call.*Unresolved host-daemon restart continuation");
  await assert.rejects(api.resume(r.owner, r.id), diagnostic);
  await assert.rejects(api.close(r.owner, r.id), diagnostic);
  assert.deepEqual(store.get(r.id), held);
  assert.equal(dispatches.length, 0);
});

// Resolve routine loop stops: prompts, automatic retries, evidence record, direct Verify repair and settling.
const question = { question: "Use the fixture?", evidence: "Existing fixture", consequence: "Use the selected input", kind: "routine" as const, planRevision: false };
const archiveBlock = { ...clean, kind: "blocked" as const, evidence: "Archive pending" };

async function startedRun(t: TestContext, versioned = false, legacy = false) {
  const f = harness(t);
  f.hooks.prepare = () => ({ id: "prepared", destination: "archive", verified: domainEvidence });
  const id = (await f.api.start("parent", request))!.handoff;
  // These existing scenarios also specify compatibility with already saved handoffs.
  if (!versioned) f.store.update(f.store.get(id), v => { delete v.args.coordinatorVersion; });
  if (legacy) f.store.update(f.store.get(id), v => { delete v.args.recovery; });
  return { f, id, run: await phaseRun(f, id) };
}
const proceed = (stage: TestStage): RunResult =>
  stage === "Review" ? scoped : stage === "Verify" ? clean : stage === "Archive" ? archiveBlock : done;

test("every prompt carries the evidence record and the phase rules reach the right assignments", async () => {
  const evidence = { Apply: { attempt: "earlier", call: "call-1", result: done, full: "input-hash", meaning: "plan" } };
  const review = await trace("review", [finding, done, clean, done, clean, done], undefined, { evidence });
  for (const { prompt } of review.calls) assertNoDuplicatedContext(prompt);
  for (const { stage, prompt } of review.calls) {
    const note = /results kept only in the Accepted evidence record are not missing evidence/i;
    if (stage === "Review" || stage === "Revise") assert.match(prompt, note);
    else assert.doesNotMatch(prompt, note);
    const isolated = /Do not install into, reconfigure or otherwise change the owner's running applications, installed plugins or user configuration[\s\S]*isolated instance that you start and stop yourself[\s\S]*report blocked naming the check/;
    if (stage === "Apply" || stage === "Verify") assert.match(prompt, isolated);
    else assert.doesNotMatch(prompt, isolated);
    assert.doesNotMatch(prompt, /can pass now and fail after archive|scratch directory outside them/);
  }
  const waits = /Never end a turn before submitting the workflow result[^\n]*Split a command that cannot finish within the foreground limit[^\n]*Stop a command you cannot wait for, then report blocked and name it[^\n]*follow it and submit again in this same call/;
  const everyStage = [...review.calls, ...(await trace("review", [clean, done, finding, done, clean, done])).calls];
  assert.deepEqual([...new Set(everyStage.map(({ title }) => title.split(":")[0]))].sort(), ["Apply", "Archive", "Repair", "Review", "Revise", "Verify"]);
  for (const { stage, prompt } of [...everyStage, ...(await trace("reconcile", [done])).calls]) {
    if (stage === "Archive") {
      assert.doesNotMatch(prompt, /Never end a turn before submitting the workflow result/);
      assert.match(prompt, /run it in the foreground with nextAction\.handoff/);
    } else assert.match(prompt, waits);
    assert.match(prompt, /Run commands in the foreground\. Report any uncertain process\./);
  }
  const reviewPrompt = review.calls.find(({ stage }) => stage === "Review")!.prompt;
  assert.match(reviewPrompt, /tracked task that requires Apply to edit planning artifacts[^\n]*beyond marking its checkbox complete[^\n]*Apply reports the result in its phase result/);
  assert.match(reviewPrompt, /tracked task whose acceptance needs the change to be archived first[^\n]*sequence the work so the check passes before archive or move it to the plan's workflow follow-up/);
  for (const prompt of [review.calls.find(({ stage }) => stage === "Revise")!.prompt])
    assert.match(prompt, /no tracked task may require Apply to edit planning artifacts[^\n]*no tracked task may need the change archived first/);
});

test("the script leaves failed calls with their exact stock error", async () => {
  await assert.rejects(trace("review", [clean, new Error("provider refused"), done]), /^Error: provider refused$/);
  await assert.rejects(trace("review", [clean, done, finding, new Error("repair crash"), done]), /^Error: repair crash$/);
});

test("Archive and Inspect failures are not retried", async () => {
  const execute = Object.getPrototypeOf(async () => {}).constructor("args", "agent", "phase",
    workflowSource.slice(workflowSource.indexOf("const text =")));
  for (const [entry, fails] of [["review", "Archive"], ["reconcile", "Archive"]] as const) {
    const seen: string[] = [];
    await assert.rejects(execute({ entry, change: "feature", workspace, skills: {}, phaseModels: scriptedPhaseModels },
      async (_prompt: string, { phase }: { phase: string }) => {
        seen.push(phase);
        if (phase === fails) throw new Error(phase + " crash");
        const kind = phase === "Review" || phase === "Verify" ? "clean" : "done";
        return { receipt: "loop-rc-v2:" + kind + "::" + "a".repeat(64) };
      }, () => {}), new RegExp("^Error: " + fails + " crash$"));
    assert.equal(seen.filter(phase => phase === fails).length, 1);
  }
});

test("only a Loop-marked retryable block dispatches a retry and a retry's block is final", async () => {
  const retryable = { ...blocked, evidence: "first report", retryable: true };
  const retried = await trace("review", [clean, retryable, done, clean, done]);
  assert.deepEqual(retried.calls.map(({ stage }) => stage), ["Review", "Apply", "Apply", "Verify", "Archive"]);
  assert.match(retried.calls[2].prompt, /fresh replacement for the earlier blocked call/);
  const final = { ...blocked, evidence: "retry report" };
  const stopped = await trace("review", [clean, retryable, final]);
  assert.deepEqual(stopped.calls.map(({ stage }) => stage), ["Review", "Apply", "Apply"]);
  assert.deepEqual(stopped.outcome, { kind: "blocked", applied: final });
  const verify = await trace("review", [clean, done, retryable, final]);
  assert.deepEqual(verify.calls.map(({ stage }) => stage), ["Review", "Apply", "Verify", "Verify"]);
  const plain = await trace("review", [clean, blocked]);
  assert.deepEqual(plain.calls.map(({ stage }) => stage), ["Review", "Apply"]);
  // A repair round retries its own first block even after an earlier retry in the attempt.
  const later = await trace("review", [clean, done, finding, retryable, done, clean, done]);
  assert.deepEqual(later.calls.map(({ stage }) => stage), ["Review", "Apply", "Verify", "Apply", "Apply", "Verify", "Archive"]);
});

test("a first block gets one fresh worker, records no decision and is listed as an automatic step", async t => {
  const { f, id, run } = await startedRun(t);
  let applies = 0;
  const stages: TestStage[] = [];
  await run.execute((stage, prompt, cleared) => {
    stages.push(stage);
    if (stage === "Apply" && ++applies === 1) return { result: { ...blocked, evidence: "first report", retryable: true }, decision: question };
    if (stage === "Apply") {
      assert.equal(f.store.get(id).decision, undefined);
      assert.match(prompt, /fresh replacement for the earlier blocked call/);
      assert.ok("clearance" in cleared && cleared.accepted.some(entry => entry.call === cleared.evidence.Review));
    }
    return proceed(stage);
  });
  assert.deepEqual(stages, ["Review", "Apply", "Apply", "Verify", "Archive"]);
  assert.equal(f.store.get(id).decision, undefined);
  const [step, ...others] = (await f.reload().status("parent", id))!.automaticSteps;
  assert.equal(others.length, 0);
  const retry = run.history.calls[2];
  assert.deepEqual({ ...step, at: undefined }, { kind: "blocked-retry", run: run.history.run.id, call: retry.id,
    worker: retry.childThreadId, at: undefined, reason: step.reason });
  assert.match(step.reason, new RegExp(run.history.calls[1].id + ".*reported blocked.*first report"));
  assert.equal(typeof step.at, "number");
});

test("a pending Apply decision or drift past the automatic limit forces a block that is not retryable", async t => {
  const { f, id, run } = await startedRun(t);
  f.store.update(f.store.get(id), v => { v.autoRevisions = 2; });
  const stages: TestStage[] = [];
  const outcome = await run.execute((stage) => {
    stages.push(stage);
    if (stage === "Apply") f.snapshots.value = { ...domainEvidence, meaning: "different", full: "changed" };
    return proceed(stage);
  });
  assert.deepEqual(stages, ["Review", "Apply"]);
  assert.equal(outcome.kind, "blocked");
  const saved = f.store.get(id);
  assert.equal(saved.decision?.planRevision, true);
  assert.equal((saved.latest?.result as { retryable?: boolean }).retryable, undefined);
  assert.deepEqual((await f.api.status("parent", id))!.automaticSteps, []);
});

test("a block that asks for a plan revision past the automatic limit takes the decision route with no retry", async t => {
  const { f, id, run } = await startedRun(t);
  f.store.update(f.store.get(id), v => { v.autoRevisions = 2; });
  const stages: TestStage[] = [];
  const revision = { ...question, kind: "scope" as const, planRevision: true };
  const outcome = await run.execute((stage) => {
    stages.push(stage);
    return stage === "Apply" ? { result: blocked, decision: revision } : proceed(stage);
  });
  assert.deepEqual(stages, ["Review", "Apply"]);
  assert.equal(outcome.kind, "blocked");
  assert.equal(f.store.get(id).decision?.question, question.question);
  assert.equal((f.store.get(id).latest?.result as { retryable?: boolean }).retryable, undefined);
});

for (const scenario of [
  { name: "only the first block asked a question", first: question, second: undefined },
  { name: "the retry asked its own question", first: question,
    second: { ...question, question: "Which fixture, instead?", evidence: "Retry evidence" } },
] as const)
  test("when the retry blocks, " + scenario.name + ", the owner gets one decision with both reports", async t => {
    const { f, id, run } = await startedRun(t);
    let applies = 0;
    const stages: TestStage[] = [];
    const outcome = await run.execute((stage) => {
      stages.push(stage);
      if (stage !== "Apply") return proceed(stage);
      return ++applies === 1
        ? { result: { ...blocked, evidence: "first report", retryable: true }, decision: scenario.first }
        : { result: { ...blocked, evidence: "retry report", retryable: true }, decision: scenario.second };
    });
    assert.deepEqual(stages, ["Review", "Apply", "Apply"]);
    assert.equal(outcome.kind, "blocked");
    const chosen = scenario.second ?? scenario.first;
    const { decision } = f.store.get(id);
    assert.equal(decision?.question, chosen.question);
    assert.equal(decision?.planRevision, false);
    assert.ok(decision?.evidence.includes(chosen.evidence));
    assert.match(decision!.evidence, /First blocked report: [^\n]*first report/);
    assert.match(decision!.evidence, /Retry blocked report: [^\n]*retry report/);
    assert.equal(f.store.get(id).latest?.retryable, undefined);
  });

test("scope and permission requests suppress an explicit retry and must be typed", async t => {
  for (const kind of ["scope", "permission"] as const) {
    const { f, id, run } = await startedRun(t);
    await (await run.begin("Review"))(clean);
    const first = await run.begin("Apply");
    const submitted = { ...blocked, retryable: true };
    await assert.rejects(first(submitted, { ...question, planRevision: true }), /requires a scope decision/);
    assert.equal(f.store.get(id).latest?.phase, "Review");
    const receipt = receiptRoute(await first(submitted, { ...question, kind }));
    assert.equal(receipt.retryable, false);
    assert.deepEqual(f.store.get(id).latest?.result, submitted);
    await assert.rejects(run.open("Apply"), /phase gate|decision|authorize a retry/i);
    assert.equal(f.store.get(id).decision?.kind, kind === "scope" ? "scope" : undefined);
  }
});

for (const replace of [false, true]) {
  test((replace ? "a terminal replacement block" : "an ordinary block") + " offers explicit owner resume after settlement", async t => {
    const { f, id, run } = await startedRun(t);
    const terminalBlock = { ...blocked, evidence: "Fixture prerequisite unavailable", ...(replace && { retryable: true }) };
    let applies = 0;
    const outcome = await run.execute(stage => stage !== "Apply" ? proceed(stage)
      : ++applies === 1 && replace ? { ...blocked, retryable: true } : terminalBlock);
    assert.deepEqual(run.history.calls.map(call => call.phase), replace ? ["Review", "Apply", "Apply"] : ["Review", "Apply"]);
    assert.equal(outcome.kind, "blocked");
    const status = async () => (await f.api.status("parent", id))!;
    assert.equal((await status()).recovery, undefined);
    Object.assign(run.history.run, { status: "succeeded", result: outcome });

    const last = run.history.calls.at(-1)!;
    f.hooks.queue = worker => worker === last.childThreadId ? [{ id: "fixture-pending" }] : [];
    const unsettled = await status();
    assert.match(unsettled.settlement!, /queued work or retry/);
    assert.equal(unsettled.recovery, undefined);
    delete f.hooks.queue;

    const receipt = last.result;
    last.result = { receipt: "fixture-conflicting-receipt" };
    assert.equal((await status()).recovery, undefined);
    last.result = receipt;

    const report = await f.api.advance("parent", run.history.run.id);
    assert.deepEqual(report.stopReason, { kind: "blocked", evidence: terminalBlock.evidence });
    assert.deepEqual(report.latest?.result, terminalBlock);
    assert.equal(report.latest?.retryable, undefined);
    assert.equal(report.checkoutReleased, false);
    assert.equal(report.decision, undefined);
    assert.equal(report.settlement, undefined);
    assert.equal(report.settling, undefined);
    assert.equal(f.dispatches.length, 1);
    const command = "bb openspec-loop resume " + id + " --json";
    assert.equal(report.recovery?.kind, "resume");
    assert.equal(report.recovery.command, command);
    assert.deepEqual([report.recoverySummary.state, report.recoverySummary.action], ["owner-action", command]);
    assert.equal(report.recoverySummary.budget.used, 0);
    assert.deepEqual(await status(), report);

    const cli = loopCommand(f.api);
    const resumed = await cli(command.split(" ").slice(2), { threadId: "parent" } as Parameters<typeof cli>[1]);
    assert.equal(resumed.exitCode, 0);
    assert.equal(f.dispatches.length, 2);
    assert.equal(f.dispatches[1].entry, "review");
  });
}

test("a block in a later repair round gets its own retry after an earlier retry", async t => {
  const { f, id, run } = await startedRun(t);
  const stages: string[] = [];
  let applies = 0, verifies = 0;
  await run.execute((stage) => {
    stages.push(stage);
    if (stage === "Apply" && [1, 3].includes(++applies)) return { ...blocked, retryable: true };
    if (stage === "Verify" && ++verifies === 1) return finding;
    return proceed(stage);
  });
  assert.deepEqual(stages, ["Review", "Apply", "Apply", "Verify", "Apply", "Apply", "Verify", "Archive"]);
  assert.deepEqual((await f.api.status("parent", id))!.automaticSteps.map(step => step.kind), ["blocked-retry", "blocked-retry"]);
});

// Recovery policy and infrastructure classification.
test("a new start pins the recovery policy and a legacy record never gains it", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  assert.deepEqual(f.store.get(id).args.recovery, { version: 1 });
  f.store.update(f.store.get(id), v => { delete v.args.recovery; });
  const legacy = f.store.get(id);
  await f.api.status("parent", id);
  await f.reload().status("parent", id);
  assert.deepEqual(f.store.get(id), legacy);
  assert.equal("recovery" in f.store.get(id).args, false);
});

for (const pinned of [true, false])
  test("a resume successor " + (pinned ? "copies the pinned recovery policy" : "of a legacy record adds none"), async t => {
    const { api, r, h, store, snapshots, dispatches } = failedVerifyFixture(t);
    if (!pinned) {
      store.update(r, record => { delete record.args.recovery; });
      delete (h.run.args as { recovery?: unknown }).recovery;
    }
    snapshots.value = { ...domainEvidence, full: "plan changed", meaning: "new scope" };
    await api.resume(r.owner, r.id);
    assert.deepEqual(store.get(r.id).args.recovery, pinned ? { version: 1 } : undefined);
    assert.deepEqual(dispatches[0].recovery, pinned ? { version: 1 } : undefined);
  });

function failedTurnOf(providers: object[], status = "failed", error = "boom") {
  const events = lifecycleEvents("w", "spawn", status);
  const outcome = events.at(-1)!;
  Object.assign(outcome.data, { error: { message: error } });
  const extra = providers.map((data, index) => ({ ...outcome, type: (data as { type?: string }).type ?? "provider/error", id: "extra-" + index,
    data: (data as { data?: object }).data ?? data }));
  const rows = [...events.slice(0, -1), ...extra, outcome].map((event, index) => ({ ...event, seq: index + 1, createdAt: index + 1 })) as never[];
  const call = { type: "call", id: "c", status: "failed", phase: "Apply", source: "live", childThreadId: "w", runId: "r",
    startedAt: 1, lastActivityAt: 1, finishedAt: 100, error, result: null, repairAttempts: 0 } as never;
  return failedCallTurn(rows, call);
}
const providerError = (detail: string, errorInfo?: object) => ({ providerThreadId: "w-session", detail, ...(errorInfo && { errorInfo }) });

test("failure classification admits only structured transport facts or a narrow signature in the terminal provider error", () => {
  const info = (category: string, httpStatusCode: number | null, providerCode: string | null) => ({ category, httpStatusCode, providerCode });
  const infrastructure = (signal: string) => ({ kind: "infrastructure", signal });
  assert.deepEqual(classifyFailure(failedTurnOf([providerError("socket hang up", info("network", null, "ECONNRESET"))])), infrastructure("ECONNRESET"));
  assert.deepEqual(classifyFailure(failedTurnOf([providerError("slow down", info("rate_limit", 429, null))])), infrastructure("HTTP 429"));
  assert.deepEqual(classifyFailure(failedTurnOf([providerError("getaddrinfo ENOTFOUND api.example.com")])), infrastructure("ENOTFOUND"));
  // The real-outage shape: the stock error is the provider detail, earlier provider errors will retry, one terminal error has the signature.
  const outage = failedTurnOf([
    { type: "provider/error", data: { providerThreadId: "w-session", detail: "Reconnecting 1/5", willRetry: true } },
    providerError("stream error: getaddrinfo ENOTFOUND api.example.com")], "failed", "stream error: getaddrinfo ENOTFOUND api.example.com");
  assert.deepEqual(classifyFailure(outage), infrastructure("ENOTFOUND"));
  const other = { kind: "other" };
  for (const [label, turn] of [
    ["HTTP 500 even with a token in the message", failedTurnOf([providerError("ENOTFOUND upstream", info("server", 500, null))])],
    ["authentication category with HTTP 401", failedTurnOf([providerError("denied", info("authentication", 401, null))])],
    ["authentication category without codes", failedTurnOf([providerError("ENOTFOUND", info("authentication", null, null))])],
    ["ETIMEDOUT", failedTurnOf([providerError("connect ETIMEDOUT 1.2.3.4:443")])],
    ["an unexplained timeout", failedTurnOf([providerError("request timed out")])],
    ["an authentication refusal", failedTurnOf([providerError("401 Unauthorized: invalid API key")])],
    ["an unstructured authentication refusal with a transport token", failedTurnOf([providerError("Authentication failed (401 Unauthorized): ENOTFOUND")])],
    ["a permission refusal with a transport token", failedTurnOf([providerError("Permission denied while resolving ECONNRESET")])],
    ["HTTP 403 with a transport code", failedTurnOf([providerError("blocked", info("server", 403, "ECONNRESET"))])],
    ["an authentication category with a transport token", failedTurnOf([providerError("ECONNRESET", info("permission_denied", null, "ECONNRESET"))])],
    ["a transport code with a conflicting HTTP status", failedTurnOf([providerError("reset", info("network", 502, "ECONNRESET"))])],
    ["a transport token only on a retried event before a terminal authentication refusal", failedTurnOf([
      { type: "provider/error", data: { providerThreadId: "w-session", detail: "getaddrinfo ENOTFOUND api.example.com", willRetry: true } },
      providerError("Authentication failed: invalid key")])],
    ["two different tokens", failedTurnOf([providerError("ENOTFOUND then ECONNRESET")])],
    ["a token inside a longer word", failedTurnOf([providerError("XENOTFOUNDY")])],
    ["owner cancellation", failedTurnOf([providerError("ENOTFOUND")], "interrupted")],
    ["a structured-output failure", failedTurnOf([providerError("ENOTFOUND")], "failed", "Structured output failed after 2 corrective turns: ENOTFOUND")],
    ["a token only in tool output or model text", failedTurnOf([{ type: "item/completed", data: { item: { text: "ENOTFOUND api.example.com" } } }])],
    ["two candidate failed turns", (() => {
      const first = lifecycleEvents("w", "spawn", "failed"), second = lifecycleEvents("w", "retry", "failed", 4);
      const rows = [...first, ...second].map((event, index) => ({ ...event, seq: index + 1, createdAt: index + 1 })) as never[];
      return failedCallTurn(rows, { type: "call", id: "c", status: "failed", source: "live", startedAt: 1, lastActivityAt: 1,
        finishedAt: 100, error: "boom", result: null, repairAttempts: 0 } as never);
    })()],
  ] as const) assert.deepEqual(classifyFailure(turn), other, label);
});

function defer(run: Awaited<ReturnType<typeof phaseRun>>, f: ReturnType<typeof harness>, error: string, providers: object[] | null) {
  f.hooks.lifecycle = worker => {
    if (!worker.startsWith("worker-") || !run.history.calls.some(call => call.childThreadId === worker && call.status === "failed")) return undefined;
    const events = lifecycleEvents(worker, "spawn", "failed");
    const outcome = events.at(-1)!;
    Object.assign(outcome.data, { error: { message: error } });
    const extra = (providers ?? []).map((data, index) => ({ ...outcome, type: "provider/error", id: "pe-" + index, data: { ...data, providerThreadId: worker + "-session" } }));
    return [...events.slice(0, -1), ...extra, outcome].map((event, index) => ({ ...event, seq: index + 1, createdAt: index + 1 }));
  };
}

test("under the policy a transport failure ends the attempt with a reconfirmed deferral and no retry worker", async t => {
  const { f, id, run } = await startedRun(t);
  const stages: string[] = [];
  const error = "getaddrinfo ENOTFOUND api.example.com";
  defer(run, f, error, [providerError(error)]);
  const before = f.store.get(id);
  await assert.rejects(run.execute(stage => {
    stages.push(stage);
    return stage === "Apply" ? { fail: error } : proceed(stage);
  }), /ENOTFOUND/);
  assert.deepEqual(stages, ["Review", "Apply"]);
  const status = (await f.reload().status("parent", id))!;
  const [step, ...others] = status.automaticSteps;
  assert.equal(others.length, 0);
  const failed = run.history.calls.at(-1)!;
  assert.deepEqual({ ...step, at: undefined, reason: undefined, dueAt: undefined }, { kind: "deferral", signal: "ENOTFOUND", confirmed: true,
    run: run.history.run.id, call: failed.id, worker: failed.childThreadId, at: undefined, reason: undefined, dueAt: undefined,
    deferredFailure: { eventId: "spawn-3", finishedAt: failed.finishedAt, providerDelayMs: 0 } });
  // The first successor is due one minute after the failed call finished, stored as an absolute time.
  assert.equal(step.dueAt, failed.finishedAt! + 60_000);
  assert.match(step.reason, /ENOTFOUND/);
  const after = f.store.get(id);
  assert.equal(after.decision, undefined);
  assert.equal(after.autoRevisions, before.autoRevisions);
  assert.deepEqual(after.answers, before.answers);
  // A repeat read records nothing more.
  assert.equal((await f.reload().status("parent", id))!.automaticSteps.length, 1);
});

test("only attributed initial provider failures enter delayed recovery", async t => {
  for (const [policy, error] of [
    [false, "getaddrinfo ENOTFOUND api.example.com"],
    [true, "provider refused"],
    [true, "connect ETIMEDOUT 1.2.3.4:443"],
    [true, "Structured output failed after 2 corrective turns: ENOTFOUND"],
  ] as const) {
    const { f, id, run } = await startedRun(t, false, !policy);
    const stages: string[] = [];
    await assert.rejects(run.execute(stage => {
      stages.push(stage);
      return stage === "Apply" ? { fail: error } : proceed(stage);
    }));
    assert.deepEqual(stages, ["Review", "Apply"]);
    const status = (await f.api.status("parent", id))!;
    assert.equal(status.callError, error);
    assert.deepEqual(status.automaticSteps, []);
  }
});

test("stock error text without provider attribution cannot create a deferral", async t => {
  const { f, id, run } = await startedRun(t);
  const error = "tool output: getaddrinfo ENOTFOUND api.example.com";
  defer(run, f, error, null);
  await assert.rejects(run.execute(stage => stage === "Apply" ? { fail: error } : proceed(stage)));
  const status = (await f.reload().status("parent", id))!;
  assert.deepEqual(status.automaticSteps, []);
  assert.equal(status.stockError, error);
  assert.equal(status.providerCause, undefined);
  assert.equal(status.state, "failed");
  assert.equal(status.recovery?.kind, "resume");
});

// Bounded infrastructure recovery.
const outageError = "getaddrinfo ENOTFOUND api.example.com";
const clock = 1_700_000_000_000;
async function deferredApply(t: TestContext, error = outageError, providers: object[] | null = [providerError(error)]) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: clock });
  const { f, id, run } = await startedRun(t);
  defer(run, f, error, providers);
  await assert.rejects(run.execute(stage => stage === "Apply" ? { fail: error } : proceed(stage)));
  return { f, id, run, runId: run.history.run.id, failedAt: run.history.calls.at(-1)!.finishedAt! };
}

for (const policy of [false, true]) {
  test("unavailable worker metadata leaves the initial stock failure visible " + (policy ? "with recovery" : "without recovery"), async t => {
    const { f, id, run } = await startedRun(t, false, !policy);
    defer(run, f, outageError, [providerError(outageError)]);
    await assert.rejects(run.execute(stage => stage === "Apply" ? { fail: outageError } : proceed(stage)));
    const call = run.history.calls.at(-1)!;
    const runId = run.history.run.id;
    const stockError = "Stock run failed during Apply";
    run.history.run.error = stockError;
    const before = f.store.get(id);
    const rejectWorkerMetadata = (ids: string[]) => {
      if (ids.includes(call.childThreadId!)) throw new Error("Fixture metadata lookup failed");
    };
    f.hooks.workerMetadata = rejectWorkerMetadata;
    const reports = () => [
      () => f.api.status("parent", id),
      () => f.api.advance("parent", runId),
    ];
    for (const observe of reports()) {
      const report = (await observe())!;
      assert.deepEqual([report.workflowId, report.runPhase, report.callId, report.callPhase, report.callChild],
        [runId, "Apply", call.id, "Apply", call.childThreadId]);
      assert.deepEqual([report.stockError, report.callError], [stockError, outageError]);
      assert.equal(report.providerCause, undefined);
      assert.match(report.failureAttribution!, /Fixture metadata lookup failed/);
      assert.equal(report.checkoutReleased, false);
      assert.deepEqual(report.latest, before.latest);
      assert.deepEqual(report.automaticSteps, []);
      assert.equal(report.recoverySummary.budget.used, 0);
    }
    assert.equal(f.store.get(id).workflowId, runId);
    assert.equal(f.dispatches.length, 1);
    delete f.hooks.workerMetadata;
    if (policy) {
      f.db.exec("CREATE TRIGGER fail_deferral BEFORE UPDATE ON workflow_handoffs BEGIN SELECT RAISE(ABORT, 'fixture write failure'); END");
      for (const observe of reports()) await assert.rejects(observe(), /fixture write failure/);
      f.db.exec("DROP TRIGGER fail_deferral");
    }
    for (const observe of reports()) {
      const report = (await observe())!;
      assert.deepEqual([report.stockError, report.callError], [stockError, outageError]);
      assert.equal(report.providerCause, outageError);
      assert.equal(report.failureAttribution, undefined);
      assert.deepEqual(report.automaticSteps.map(step => step.kind), policy ? ["deferral"] : []);
    }
    if (policy) {
      const saved = f.store.get(id);
      t.mock.timers.enable({ apis: ["Date"], now: saved.automatic![0].dueAt! });
      f.hooks.workerMetadata = rejectWorkerMetadata;
      const report = await f.api.advance("parent", runId);
      assert.deepEqual(report.automaticSteps, saved.automatic);
      assert.equal(report.recoverySummary.budget.used, 0);
      assert.equal(f.dispatches.length, 1);
      assert.equal(report.workflowId, runId);
    }
  });
}

test("a deferred outage is scheduled, then launches exactly one recovery successor once due", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  const before = f.store.get(id);
  const early = await f.api.advance("parent", runId);
  assert.deepEqual(early.recovery, { kind: "scheduled", dueAt: failedAt + 60_000, command: "bb openspec-loop advance " + runId + " --json",
    instruction: early.recovery!.instruction });
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).recoveryBudget, undefined);
  assert.equal(early.callError, outageError);
  assert.equal(early.providerCause, outageError);
  assert.deepEqual(before.acceptances?.map(entry => entry.phase), ["Review"]);
  assert.equal(f.store.get(id).args.attempt, before.args.attempt);
  t.mock.timers.setTime(failedAt + 59_999);
  assert.equal((await f.api.advance("parent", runId)).recovery?.kind, "scheduled");
  t.mock.timers.setTime(failedAt + 60_000);
  await f.api.advance("parent", runId);
  assert.equal(f.dispatches.length, 2);
  const after = f.store.get(id);
  assert.equal(after.submission?.reason, "recovery");
  assert.equal(after.predecessor, runId);
  assert.equal(after.continuation, undefined);
  assert.equal(after.recoveryBudget?.used, 1);
  assert.equal(after.recoveryBudget?.slots.length, 1);
  assert.equal(after.automatic!.filter(step => step.kind === "deferral").length, 1);
  // Replay, a reload and status reads launch nothing and spend nothing.
  await f.api.advance("parent", runId);
  await f.reload().advance("parent", runId);
  await f.reload().status("parent", id);
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
});

for (const when of ["before eligibility", "before dispatch"] as const) {
  test("a reopened call with the same outage invalidates the deferral " + when, async t => {
    const { f, id, run, runId, failedAt } = await deferredApply(t);
    const initial = await f.api.advance("parent", runId);
    const [deferral] = initial.automaticSteps;
    assert.equal(initial.recovery?.kind, "scheduled");
    assert.equal(initial.recoverySummary.next, failedAt + 60_000);
    const call = run.history.calls.at(-1)!;
    const worker = call.childThreadId!;
    const lifecycle = f.hooks.lifecycle;
    const original = lifecycle(worker) as ReturnType<typeof lifecycleEvents>;
    const retryError = "getaddrinfo ENOTFOUND retry.example.com";
    const reopenedAt = failedAt + 30_000;
    const retry = lifecycleEvents(worker, "retry", "failed", original.length);
    Object.assign(retry[0].data, { retryOfRequestId: "spawn", retryAttempt: 2 });
    const outcome = retry.pop()!;
    Object.assign(outcome.data, { error: { message: retryError } });
    const rows = [...original, ...[...retry, {
      ...outcome, type: "provider/error", id: "retry-provider",
      data: { ...providerError(retryError), providerThreadId: worker + "-session" },
    }, outcome].map((event, index) => ({ ...event, seq: original.length + index + 1, createdAt: reopenedAt + index + 1 }))];
    const reopen = () => {
      Object.assign(call, { lastActivityAt: reopenedAt, finishedAt: reopenedAt + 1_000,
        error: retryError });
      stopRun(run, retryError);
      f.workers.get(worker)!.archived = true;
      f.hooks.lifecycle = id => id === worker ? rows : lifecycle(id);
      f.hooks.retryDecision = id => id === worker ? { requestId: "retry", decision: { kind: "decline" } } : null;
      assert.equal(failedCallTurn(rows as Parameters<typeof failedCallTurn>[0], call)?.outcome.id, outcome.id);
    };
    if (when === "before eligibility") reopen();
    else {
      f.hooks.stockAccess = () => {
        if (f.store.get(id).submission?.reason !== "recovery") return;
        delete f.hooks.stockAccess;
        reopen();
      };
    }

    t.mock.timers.setTime(failedAt + 60_000);
    const refused = await f.reload().advance("parent", runId);
    assert.equal(refused.settlement, undefined);
    assert.equal(f.dispatches.length, 1);
    assert.equal(f.store.get(id).workflowId, runId);
    assert.equal(f.store.get(id).recoveryBudget, undefined);
    assert.deepEqual(refused.automaticSteps, [deferral]);
    assert.match(deferral.reason, /ENOTFOUND api\.example\.com/);
    assert.equal(refused.callError, retryError);
    assert.equal(refused.providerCause, retryError);
    assert.equal(refused.recovery?.kind, "resume");
    assert.equal(refused.recovery?.command, "bb openspec-loop resume " + id + " --json");
    if (when === "before dispatch") assert.match(refused.submissionDiagnostic!, /no longer eligible/);

    t.mock.timers.setTime(call.finishedAt! + 60_000);
    await f.reload().advance("parent", runId);
    assert.equal(f.dispatches.length, 1);
    assert.equal(f.store.get(id).recoveryBudget, undefined);
    await f.reload().resume("parent", id);
    assert.equal(f.dispatches.length, 2);
    assert.equal(f.store.get(id).submission?.reason, "resume");
    assert.equal(f.store.get(id).recoveryBudget, undefined);
  });
}

test("a longer provider delay is honored and changing it invalidates the deferral", async t => {
  const errorWithDelay = (retryAfterMs: number) => providerError(outageError, { providerCode: "ENOTFOUND", retryAfterMs });
  const { f, id, run, runId, failedAt } = await deferredApply(t, outageError, [errorWithDelay(90_000)]);
  t.mock.timers.setTime(failedAt + 60_000);
  const scheduled = await f.api.advance("parent", runId);
  assert.equal(scheduled.recovery?.kind, "scheduled");
  assert.equal(scheduled.recoverySummary.next, failedAt + 90_000);
  assert.equal(f.dispatches.length, 1);

  defer(run, f, outageError, [errorWithDelay(120_000)]);
  t.mock.timers.setTime(failedAt + 90_000);
  const refused = await f.reload().advance("parent", runId);
  assert.equal(refused.settlement, undefined);
  assert.equal(refused.recovery?.kind, "resume");
  assert.deepEqual(refused.automaticSteps, scheduled.automaticSteps);
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).recoveryBudget, undefined);
});

test("the same attributable outage on a block replacement takes explicit owner resume", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: clock });
  const { f, id, run } = await startedRun(t);
  defer(run, f, outageError, [providerError(outageError)]);
  const first = { ...blocked, retryable: true, evidence: "First accepted block" };
  let applies = 0;
  await assert.rejects(run.execute(stage => stage !== "Apply" ? proceed(stage)
    : ++applies === 1 ? first : { fail: outageError }), /ENOTFOUND/);
  const runId = run.history.run.id;
  const report = await f.api.advance("parent", runId);
  assert.deepEqual(run.history.calls.map(call => call.phase), ["Review", "Apply", "Apply"]);
  assert.deepEqual(report.latest?.result, first);
  assert.equal(report.callError, outageError);
  assert.equal(report.providerCause, outageError);
  assert.equal(report.recoverySummary.state, "owner-action");
  assert.equal(report.recoverySummary.action, "bb openspec-loop resume " + id + " --json");
  assert.equal(report.decision, undefined);
  t.mock.timers.setTime(clock + 60_001);
  await f.api.advance("parent", runId);
  const replay = await f.reload().advance("parent", runId);
  assert.equal(replay.automaticSteps.some(step => step.kind === "deferral"), false);
  assert.equal(replay.recoverySummary.budget.used, 0);
  assert.equal(f.dispatches.length, 1);
});

for (const replacement of ["accepted block", "stock failure"] as const) {
  test("native denial controls a replacement with an outstanding routine question and " + replacement, async t => {
    const { f, id, run } = await startedRun(t);
    await (await run.begin("Review"))(clean);
    const first = { ...blocked, retryable: true, evidence: "First accepted block" };
    await (await run.begin("Apply"))(first, question);
    const worker = await run.open("Apply");
    f.hooks.events = id => id === worker.thread ? [{
      ...lifecycleEvents(id).at(-1), seq: 1, type: "system/permissionGrant/lifecycle",
      data: { interactionId: "fixture-approval", status: "resolved", resolution: { decision: "deny" } },
    }] : [];
    if (replacement === "accepted block") {
      worker.call.result = stockPhaseResult(await worker.phase({ action: "result", result: blocked }));
      Object.assign(worker.call, { status: "succeeded" });
      Object.assign(run.history.run, { status: "succeeded" });
    } else {
      run.fail(worker.call, "Fixture stock failure");
      stopRun(run, "Fixture stock failure");
    }
    const report = (await f.api.status("parent", id))!;
    assert.match(report.stopReason?.evidence as string, /fixture-approval.*original BB interaction/);
    assert.equal(report.recovery, undefined);
    assert.equal(report.decision, undefined);
    const accepted = f.store.get(id).acceptances!.find(a => a.phase === "Apply");
    assert.deepEqual(accepted?.result, first);
    assert.deepEqual(accepted?.requested, question);
  });
}

test("unavailable worker evidence leaves the replacement stock failure visible and its first question unpromoted", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(clean);
  const first = { ...blocked, retryable: true, evidence: "First accepted block" };
  await (await run.begin("Apply"))(first, question);
  const worker = await run.open("Apply");
  const callError = "Replacement stock call failed";
  const stockError = "Stock run failed after retry";
  run.fail(worker.call, callError);
  stopRun(run, stockError);
  const runId = run.history.run.id;
  for (const missing of ["metadata", "events", undefined]) {
    f.hooks.workerMetadata = (ids: string[]) => {
      if (missing === "metadata" && ids.includes(worker.thread)) throw new Error("Fixture metadata lookup failed");
    };
    f.hooks.events = id => {
      if (id !== worker.thread) return [];
      if (missing === "events") throw new Error("Fixture events lookup failed");
      return [{
        ...lifecycleEvents(id).at(-1), seq: 1, type: "system/permissionGrant/lifecycle",
        data: { interactionId: "fixture-approval", status: "resolved", resolution: { decision: "deny" } },
      }];
    };
    for (const observe of [() => f.api.status("parent", id), () => f.api.advance("parent", runId)]) {
      const report = (await observe())!;
      assert.deepEqual([report.workflowId, report.runPhase, report.callId, report.callPhase, report.callChild],
        [runId, "Apply", worker.call.id, "Apply", worker.thread]);
      assert.deepEqual([report.stockError, report.callError], [stockError, callError]);
      assert.equal(report.providerCause, undefined);
      assert.deepEqual(report.latest?.result, first);
      assert.deepEqual(report.latest?.requested, question);
      assert.equal(report.decision, undefined);
      assert.equal(report.checkoutReleased, false);
      assert.equal(report.automaticSteps.some(step => step.kind === "deferral"), false);
      assert.equal(report.recoverySummary.budget.used, 0);
      if (missing) {
        assert.match(report.failureAttribution!, new RegExp("Fixture " + missing + " lookup failed"));
        assert.deepEqual(report.stopReason, { kind: "failed-call", evidence: callError });
      } else {
        assert.equal(report.failureAttribution, undefined);
        assert.match(report.stopReason?.evidence as string, /fixture-approval.*original BB interaction/);
      }
    }
  }
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).workflowId, runId);
  assert.equal(f.store.get(id).decision, undefined);
});

test("a failed Apply with partial edits recovers with the interrupted-writer reassessment", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  f.snapshots.value = { ...domainEvidence, full: "partial edits", implementation: "partial" };
  t.mock.timers.setTime(failedAt + 60_000);
  await f.api.advance("parent", runId);
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.dispatches[1].interrupted?.phase, "Apply");
  assert.equal(f.store.get(id).submission?.reason, "recovery");
});

test("recovery refuses an input change between reserve and dispatch with zero launches and no slot charged", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  t.mock.timers.setTime(failedAt + 60_000);
  const before = f.store.get(id);
  // The dispatch step reads the snapshot after the reserving transaction.
  f.hooks.snapshot = () => (f.dispatches.length === 1 && f.store.get(id).submission?.reason === "recovery" ? { ...domainEvidence, full: "changed after reserve" } : f.snapshots.value);
  const refused = await f.api.advance("parent", runId);

  assert.match(refused.submissionDiagnostic!, /Inputs changed after the recovery was reserved/);
  assert.equal(f.dispatches.length, 1);
  const after = f.store.get(id);
  assert.equal(after.workflowId, runId);
  assert.equal(after.predecessor, before.predecessor);
  assert.equal(after.recoveryBudget, undefined);
  assert.equal(after.submission?.state, before.submission?.state);
  delete f.hooks.snapshot;
  // A later advance of the same run evaluates fresh eligibility and launches.
  await f.api.advance("parent", runId);
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
});

test("recovery refuses a dispatch whose evidence changed mid-way, restores the predecessor and keeps resume available", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  await f.api.status("parent", id);
  t.mock.timers.setTime(failedAt + 60_000);
  const before = f.store.get(id);
  const lifecycle = f.hooks.lifecycle;
  // The eligibility read before the reservation sees the outage; from the reservation on, the evidence shows a different failure.
  let changed = false;
  f.hooks.lifecycle = worker => {
    const events = lifecycle(worker) as ReturnType<typeof lifecycleEvents> | undefined;
    if (f.store.get(id).submission?.reason === "recovery") changed = true;
    if (!events || !worker.startsWith("worker-") || !changed) return events;
    return events.map(event => event.type === "provider/error" ? { ...event, data: { ...event.data, detail: "disk full" } } : event);
  };
  const refused = await f.api.advance("parent", runId);
  assert.match(refused.submissionDiagnostic!, /no longer eligible/);
  assert.equal(f.dispatches.length, 1);
  const after = f.store.get(id);
  assert.deepEqual({ ...after, submission: undefined }, { ...before, submission: undefined });
  assert.equal(after.recoveryBudget, undefined);
  assert.equal(after.automatic!.filter(step => step.kind === "deferral").length, 1);
  assert.equal(refused.recovery?.kind, "resume");
});

test("an expired recovery reservation completes by plain resume once, charging the slot only at dispatch", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  t.mock.timers.setTime(failedAt + 60_000);
  const crash = f.injectCrash("before dispatch");
  void f.api.advance("parent", runId).catch(() => {});
  await crash.reached;
  crash.restore();
  const reserved = f.store.get(id);
  assert.equal(reserved.submission?.reason, "recovery");
  assert.equal(reserved.submission?.state, "reserved");
  assert.equal(reserved.recoveryBudget?.used, 0);
  assert.equal(f.dispatches.length, 1);
  // Before the lease ends nothing completes it.
  assert.equal((await f.reload().status("parent", id))!.recovery?.kind, "resume");
  f.expireLease(id);
  await assert.rejects(f.reload().resume("parent", id, true), /enters at Apply\. Use plain resume/);
  assert.equal(f.dispatches.length, 1);
  await f.reload().resume("parent", id);
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
  await f.reload().advance("parent", runId);
  assert.equal(f.dispatches.length, 2);
});

test("an expired recovery reservation whose recheck refuses lets resume continue with ordinary routing", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  t.mock.timers.setTime(failedAt + 60_000);
  const crash = f.injectCrash("before dispatch");
  void f.api.advance("parent", runId).catch(() => {});
  await crash.reached;
  crash.restore();
  f.expireLease(id);
  f.snapshots.value = { ...domainEvidence, full: "changed while crashed" };
  await f.reload().resume("parent", id);
  assert.equal(f.dispatches.length, 2);
  const after = f.store.get(id);
  assert.equal(after.submission?.reason, "resume");
  assert.equal(after.recoveryBudget, undefined);
});

test("three dispatched slots exhaust recovery, a rejected resume keeps its slot charged and nothing replenishes it", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  const delays = [60_000, 300_000, 1_800_000];
  let previous = runId, finished = failedAt;
  for (const [index, delay] of delays.entries()) {
    t.mock.timers.setTime(finished + delay - 1);
    assert.equal((await f.api.advance("parent", previous)).recovery?.kind, "scheduled", "slot " + index);
    t.mock.timers.setTime(finished + delay);
    await f.api.advance("parent", previous);
    assert.equal(f.dispatches.length, index + 2);
    assert.equal(f.store.get(id).recoveryBudget?.used, index + 1);
    // The successor fails the same way and ends its attempt.
    const run = await phaseRun(f, id);
    defer(run, f, outageError, [providerError(outageError)]);
    await assert.rejects(run.execute(stage => stage === "Review" ? scoped : stage === "Apply" ? { fail: outageError } : proceed(stage)));
    previous = run.history.run.id;
    finished = run.history.calls.at(-1)!.finishedAt!;
    await f.reload().status("parent", id);
  }
  t.mock.timers.setTime(finished + 365 * 24 * 3_600_000);
  const exhausted = await f.api.advance("parent", previous);
  assert.equal(exhausted.recovery?.kind, "resume");
  assert.match(exhausted.recovery!.instruction, /exhausted/);
  assert.equal(f.dispatches.length, 4);
  assert.equal(f.store.get(id).recoveryBudget?.used, 3);
  await f.reload().advance("parent", previous);
  assert.equal(f.dispatches.length, 4);
});

test("a rejected stock resume after dispatch restores the predecessor and keeps the slot charged", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  t.mock.timers.setTime(failedAt + 60_000);
  const launch = f.stock.launch;
  f.stock.launch = async () => ({ rejectedResume: "stock rejected the resume" });
  await f.api.advance("parent", runId);
  f.stock.launch = launch;
  const after = f.store.get(id);
  assert.equal(after.workflowId, runId);
  assert.equal(after.rejectedResume?.diagnostic, "stock rejected the resume");
  assert.equal(after.recoveryBudget?.used, 1);
  assert.equal(after.recoveryBudget?.slots.length, 1);
  assert.ok(after.recoveryBudget?.slots[0].dispatchedAt);
});

test("a rejected dispatched recovery is held: replays, reloads and later advances launch nothing and charge no slot", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  t.mock.timers.setTime(failedAt + 60_000);
  const launch = f.stock.launch;
  let launches = 0;
  f.stock.launch = async () => { launches++; return { rejectedResume: "stock rejected the resume" }; };
  await f.api.advance("parent", runId);
  const again = await f.reload().advance("parent", runId);
  assert.equal(launches, 1);
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
  assert.equal(f.store.get(id).recoveryBudget?.slots.length, 1);
  assert.equal(again.recovery?.kind, "resume");
  assert.match(again.recovery!.instruction, /stock rejected the resume/);
  t.mock.timers.setTime(failedAt + 365 * 24 * 3_600_000);
  const later = await f.reload().advance("parent", runId);
  assert.equal(launches, 1);
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
  assert.equal(f.store.get(id).recoveryBudget?.slots.length, 1);
  assert.equal(later.recovery?.kind, "resume");
  assert.match(later.recovery!.instruction, /stock rejected the resume/);
  f.stock.launch = launch;
});

// Drives a successor run that binds, then ends its own Apply attempt on a deferred outage. Returns the run id and failure time.
async function failSuccessor(f: ReturnType<typeof harness>, id: string) {
  const run = await phaseRun(f, id);
  defer(run, f, outageError, [providerError(outageError)]);
  await assert.rejects(run.execute(stage => stage === "Review" ? scoped : stage === "Apply" ? { fail: outageError } : proceed(stage)));
  await f.reload().status("parent", id);
  return { run: run.history.run.id, finished: run.history.calls.at(-1)!.finishedAt! };
}

test("after a rejected recovery an explicit resume dispatches once without charging the budget, and its successor keeps its own deadline and the remaining budget", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  t.mock.timers.setTime(failedAt + 60_000);
  const launch = f.stock.launch;
  f.stock.launch = async () => ({ rejectedResume: "stock rejected the resume" });
  await f.api.advance("parent", runId);
  f.stock.launch = launch;
  assert.equal(f.dispatches.length, 1);
  await f.reload().resume("parent", id);
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).submission?.reason, "resume");
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
  // The explicit-resume successor binds and ends on its own deferred outage.
  const successor = await failSuccessor(f, id);
  t.mock.timers.setTime(successor.finished + 300_000 - 1);
  assert.equal((await f.api.advance("parent", successor.run)).recovery?.kind, "scheduled");
  assert.equal(f.dispatches.length, 2);
  t.mock.timers.setTime(successor.finished + 300_000);
  await f.api.advance("parent", successor.run);
  assert.equal(f.dispatches.length, 3);
  assert.equal(f.store.get(id).recoveryBudget?.used, 2);
  // Replaying the earlier, already-recovered run launches nothing.
  await f.reload().advance("parent", runId);
  assert.equal(f.dispatches.length, 3);
  assert.equal(f.store.get(id).recoveryBudget?.used, 2);
});

test("without a rejection a recovery successor's own deferred failure is scheduled one five-minute delay after it and dispatches one more successor", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  t.mock.timers.setTime(failedAt + 60_000);
  await f.api.advance("parent", runId);
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
  const successor = await failSuccessor(f, id);
  t.mock.timers.setTime(successor.finished + 300_000 - 1);
  assert.equal((await f.api.advance("parent", successor.run)).recovery?.kind, "scheduled");
  t.mock.timers.setTime(successor.finished + 300_000);
  await f.api.advance("parent", successor.run);
  assert.equal(f.dispatches.length, 3);
  assert.equal(f.store.get(id).recoveryBudget?.used, 2);
});

test("elapsed time alone never makes an unconfirmed or non-infrastructure failure eligible", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t, "tool output: getaddrinfo ENOTFOUND api.example.com", null);
  t.mock.timers.setTime(failedAt + 365 * 24 * 3_600_000);
  await f.api.advance("parent", runId);
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).recoveryBudget, undefined);
});

test("evidence unavailable at first and restored after a reload yields exactly one eligible recovery", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  t.mock.timers.setTime(failedAt + 60_000);
  const lifecycle = f.hooks.lifecycle;
  f.hooks.lifecycle = () => { throw new Error("events unavailable"); };
  await f.api.advance("parent", runId);
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).automatic?.some(step => step.kind === "deferral") ?? false, false);
  f.hooks.lifecycle = lifecycle;
  await f.reload().advance("parent", runId);
  assert.equal(f.dispatches.length, 2);
  const [confirmed, ...rest] = f.store.get(id).automatic!.filter(step => step.kind === "deferral");
  assert.equal(rest.length, 0);
  assert.equal(confirmed.confirmed, true);
  assert.equal(confirmed.unconfirmed, undefined);
  await f.reload().advance("parent", runId);
  assert.equal(f.dispatches.length, 2);
});

test("evidence that changes after a confirmed deferral gives no launch and keeps one audit entry", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  await f.api.status("parent", id);
  t.mock.timers.setTime(failedAt + 60_000);
  const lifecycle = f.hooks.lifecycle;
  f.hooks.lifecycle = worker => (lifecycle(worker) as ReturnType<typeof lifecycleEvents>).map(event =>
    event.type === "provider/error" ? { ...event, data: { ...event.data, detail: "getaddrinfo ECONNRESET" } } : event);
  await f.api.advance("parent", runId);
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).automatic!.filter(step => step.kind === "deferral").length, 1);
});

test("a stop, a closed handoff, a pending decision and a handoff without the policy get no recovery successor", async t => {
  for (const mutate of [
    (v: ReturnType<ReturnType<typeof harness>["store"]["get"]>) => { v.ownerStopped = true; },
    (v: ReturnType<ReturnType<typeof harness>["store"]["get"]>) => { v.closed = true; },
    (v: ReturnType<ReturnType<typeof harness>["store"]["get"]>) => { v.decision = { id: "d", question: "q", evidence: "e", consequence: "c", kind: "routine" as const, planRevision: false }; },
    (v: ReturnType<ReturnType<typeof harness>["store"]["get"]>) => { delete v.args.recovery; },
    (v: ReturnType<ReturnType<typeof harness>["store"]["get"]>) => { v.intent = { id: "archive-intent" } as never; },
  ]) {
    const { f, id, runId, failedAt } = await deferredApply(t);
    await f.api.status("parent", id);
    t.mock.timers.setTime(failedAt + 60_000);
    f.store.update(f.store.get(id), mutate);
    await f.api.advance("parent", runId).catch(() => {});
    assert.equal(f.dispatches.length, 1);
  }
});

test("a recovery whose handoff has an active automatic-revision step run takes a full-attempt successor", async t => {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: clock });
  const { f, id } = await advanceRevision(t);
  assert.equal(f.store.get(id).args.entry, "revise");
  const run = await phaseRun(f, id);
  defer(run, f, outageError, [providerError(outageError)]);
  await assert.rejects(run.execute(() => ({ fail: outageError })));
  const runId = run.history.run.id, failedAt = run.history.calls.at(-1)!.finishedAt!;
  await f.api.status("parent", id);
  const count = f.dispatches.length;
  t.mock.timers.setTime(failedAt + 59_999);
  await f.api.advance("parent", runId);
  assert.equal(f.dispatches.length, count);
  t.mock.timers.setTime(failedAt + 60_000);
  await f.api.advance("parent", runId);
  const after = f.store.get(id);
  assert.equal(after.submission?.reason, "recovery");
  assert.equal(f.dispatches.length, count + 1);
  assert.ok(after.continuation?.runs.includes(runId));
  await f.reload().advance("parent", runId);
  assert.equal(f.dispatches.length, count + 1);
  // The successor's live calls get ordinary clearance for every phase.
  const successor = await phaseRun(f, id);
  assert.equal(f.dispatches.at(-1)!.entry, "revise");
  assert.ok("clearance" in (await successor.open("Revise")).cleared);
});

test("a refused recovery on an active automatic-revision handoff restores its step, continuation and budget", async t => {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: clock });
  const { f, id } = await advanceRevision(t);
  const run = await phaseRun(f, id);
  defer(run, f, outageError, [providerError(outageError)]);
  await assert.rejects(run.execute(() => ({ fail: outageError })));
  const runId = run.history.run.id, failedAt = run.history.calls.at(-1)!.finishedAt!;
  await f.api.status("parent", id);
  const before = f.store.get(id);
  t.mock.timers.setTime(failedAt + 60_000);
  f.hooks.snapshot = () => f.store.get(id).submission?.reason === "recovery" ? { ...domainEvidence, full: "changed after reserve" } : f.snapshots.value;
  const count = f.dispatches.length;
  await f.api.advance("parent", runId);
  delete f.hooks.snapshot;
  assert.equal(f.dispatches.length, count);
  const after = f.store.get(id);
  assert.equal(after.args.entry, before.args.entry);
  assert.deepEqual(after.continuation?.runs, before.continuation?.runs);
  assert.equal(after.recoveryBudget, undefined);
  assert.equal(after.workflowId, runId);
});

async function deferredVerify(t: TestContext) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: clock });
  const { f, id, run } = await startedRun(t);
  defer(run, f, outageError, [providerError(outageError)]);
  await assert.rejects(run.execute(stage => stage === "Verify" ? { fail: outageError } : proceed(stage)));
  return { f, id, runId: run.history.run.id, failedAt: run.history.calls.at(-1)!.finishedAt! };
}

test("a Verify deferral with an unchanged accepted Apply recovers into a fresh Verify under the strict checkpoint", async t => {
  const { f, id, runId, failedAt } = await deferredVerify(t);
  t.mock.timers.setTime(failedAt + 60_000);
  await f.api.advance("parent", runId);
  assert.equal(f.dispatches.length, 2);
  const successor = f.dispatches[1];
  assert.equal(successor.entry, "verify");
  assert.ok(successor.verifyCheckpoint);
  const after = f.store.get(id);
  assert.equal(after.submission?.reason, "recovery");
  assert.equal(after.recoveryBudget?.used, 1);
  // Its first Verify clearance is granted, and its findings reach repair and re-verification.
  const run = await phaseRun(f, id);
  const verified = await run.begin("Verify");
  await verified(finding);
  await (await run.begin("Apply"))(done);
  await (await run.begin("Verify"))(clean);
});

test("an ambiguous recovery dispatch charges one slot and never a second", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  t.mock.timers.setTime(failedAt + 60_000);
  const crash = f.injectCrash("after dispatch");
  void f.api.advance("parent", runId).catch(() => {});
  await crash.reached;
  crash.restore();
  const held = f.store.get(id);
  assert.equal(held.submission?.state, "dispatching");
  assert.equal(held.recoveryBudget?.used, 1);
  await f.reload().advance("parent", runId);
  await f.reload().resume("parent", id).catch(() => {});
  await f.reload().status("parent", id);
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
  assert.equal(f.store.get(id).recoveryBudget?.slots.length, 1);
});

test("an expired Verify-entry recovery reservation completes by --verify-only", async t => {
  const { f, id, runId, failedAt } = await deferredVerify(t);
  t.mock.timers.setTime(failedAt + 60_000);
  const crash = f.injectCrash("before dispatch");
  void f.api.advance("parent", runId).catch(() => {});
  await crash.reached;
  crash.restore();
  assert.equal(f.store.get(id).args.entry, "verify");
  f.expireLease(id);
  await f.reload().resume("parent", id, true);
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.dispatches[1].entry, "verify");
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
});

test("an expired Verify-entry recovery reservation whose inputs changed lets plain resume continue with ordinary routing", async t => {
  const { f, id, runId, failedAt } = await deferredVerify(t);
  t.mock.timers.setTime(failedAt + 60_000);
  const crash = f.injectCrash("before dispatch");
  void f.api.advance("parent", runId).catch(() => {});
  await crash.reached;
  crash.restore();
  f.expireLease(id);
  f.snapshots.value = { ...domainEvidence, full: "edited while crashed" };
  await f.reload().resume("parent", id);
  assert.equal(f.dispatches.length, 2);
  assert.notEqual(f.dispatches[1].entry, "verify");
  assert.equal(f.store.get(id).recoveryBudget, undefined);
});

test("a recovery Verify refuses direct entry at first clearance when inputs changed", async t => {
  const { f, id, runId, failedAt } = await deferredVerify(t);
  t.mock.timers.setTime(failedAt + 60_000);
  await f.api.advance("parent", runId);
  assert.equal(f.dispatches[1].entry, "verify");
  f.snapshots.value = { ...domainEvidence, full: "edited after the failed Verify" };
  const run = await phaseRun(f, id);
  await assert.rejects(run.open("Verify"), /Checkout differs from the accepted Apply checkpoint|checkpoint/);
});

test("changed inputs after a Verify deferral recover through ordinary routing, not direct Verify", async t => {
  const { f, runId, failedAt } = await deferredVerify(t);
  f.snapshots.value = { ...domainEvidence, full: "edited after the failed Verify", meaning: "plan" };
  t.mock.timers.setTime(failedAt + 60_000);
  await f.api.advance("parent", runId).catch(() => {});
  if (f.dispatches.length > 1) assert.notEqual(f.dispatches[1].entry, "verify");
});

const unsettledTask = { itemId: "task-1", taskType: "local_bash", description: "sleep 600" };
function stopRun(run: Awaited<ReturnType<typeof phaseRun>>, error: string) {
  Object.assign(run.history.run, { status: "failed", error, phase: run.history.calls.at(-1)?.phase });
}

test("the retry of a block that asked a question fails: status records that decision once with both pieces of evidence", async t => {
  const { f, id, run } = await startedRun(t);
  const stages: string[] = [];
  let applies = 0;
  await assert.rejects(run.execute((stage) => {
    stages.push(stage);
    if (stage === "Apply" && ++applies === 1) return { result: { ...blocked, evidence: "first report", retryable: true }, decision: question };
    if (stage === "Apply") return { fail: "retry crashed" };
    return proceed(stage);
  }), /retry crashed/);
  stopRun(run, "retry crashed");
  assert.deepEqual(stages, ["Review", "Apply", "Apply"]);
  assert.equal(f.store.get(id).decision, undefined);
  // The claim still waits for the failed worker, but the decision does not.
  f.hooks.commands = worker => worker === run.history.calls[2].childThreadId ? 1 : 0;
  const status = (await f.api.status("parent", id))!;
  assert.ok(status.settlement);
  const { decision } = status;
  assert.equal(decision?.question, question.question);
  assert.ok(decision?.evidence.includes(question.evidence));
  assert.match(decision!.evidence, /First blocked report: [^\n]*first report/);
  assert.match(decision!.evidence, /Retry stock error: retry crashed/);
  delete f.hooks.commands;
  const again = (await f.reload().status("parent", id))!;
  assert.deepEqual(again.decision, decision);
  assert.deepEqual(f.store.get(id).latest?.requested, question);
  assert.equal(f.dispatches.length, 1);
  await assert.rejects(f.api.resume("parent", id), /Answer the pending decision/);
  assert.equal(f.dispatches.length, 1);
});

for (const replacement of ["blocked", "failed", "new request"] as const) {
  test("owner resume delivers the answer and original evidence once after a " + replacement + " replacement", async t => {
    const { f, id, run } = await startedRun(t, true);
    const first = { ...blocked, evidence: "First worker's accepted report", retryable: true };
    const retry = { ...blocked, evidence: "Replacement worker's accepted report" };
    const firstRequest = { ...question, evidence: "First worker's decision evidence" };
    const retryRequest = { ...question, question: "Select the replacement input?", evidence: "Replacement worker's decision evidence" };
    const stockError = "Replacement stopped without an accepted result";
    let applies = 0;
    const execute = run.execute(stage => {
      if (stage !== "Apply") return proceed(stage);
      if (++applies === 1) return { result: first, decision: firstRequest };
      if (replacement === "failed") return { fail: stockError };
      return { result: retry, ...(replacement === "new request" && { decision: retryRequest }) };
    });
    if (replacement === "failed") {
      await assert.rejects(execute, new RegExp(stockError));
      stopRun(run, stockError);
    } else {
      await execute;
      completedRun(run);
    }
    assert.equal(applies, 2);

    const [, firstCall, retryCall] = run.history.calls;
    const request = replacement === "new request" ? retryRequest : firstRequest;
    const decision = (await f.api.status("parent", id))!.decision!;
    const answer = "Use the supplied selection for this change";
    assert.equal(decision.question, request.question);
    const reports = [first.evidence, replacement === "failed" ? stockError : retry.evidence];
    for (const value of [request.evidence, ...reports]) assert.ok(decision.evidence.includes(value));
    f.api.answer("parent", id, f.store.get(id).args.attempt, decision.id, answer);

    // Both source calls must still be delivered when neither is in the recent acceptance window.
    const earlier = { id: "fixture-earlier-decision", question: "Keep the earlier constraint?",
      evidence: "Independent observation", consequence: "Keep the constraint in force",
      planRevision: false, answer: "Keep that constraint" };
    f.store.update(f.store.get(id), v => {
      v.answers!.unshift(earlier);
      const filler = v.acceptances![0];
      v.acceptances!.push(...Array.from({ length: 48 }, (_, index) => ({
        ...filler, call: "fixture-call-" + index, result: scoped,
      })));
    });
    await f.reload().resume("parent", id);
    const successor = await phaseRun(f, id);
    let reviewed = false;
    await successor.execute((stage, prompt, cleared) => {
      if (stage !== "Review") return proceed(stage);
      reviewed = true;
      assert.ok("clearance" in cleared);
      const delivered = JSON.stringify(cleared);
      for (const value of [earlier.evidence, earlier.answer, firstRequest.evidence, ...reports, answer,
        ...(replacement === "new request" ? [retryRequest.evidence] : [])]) {
        assert.ok(!prompt.includes(value));
        assert.equal(delivered.split(value).length - 1, 1, value);
      }
      assert.deepEqual(cleared.answers, [earlier, {
        id: decision.id, answer, kind: request.kind, planRevision: false,
        fromRequest: replacement === "new request" ? retryCall.id : firstCall.id,
        firstBlock: firstCall.id,
        ...(replacement === "failed" ? { evidence: "Retry stock error: " + stockError } : { retryBlock: retryCall.id }),
      }]);
      assert.deepEqual(cleared.accepted.find(entry => entry.call === firstCall.id)?.result, first);
      assert.deepEqual(cleared.accepted.find(entry => entry.call === firstCall.id)?.requested, firstRequest);
      if (replacement !== "failed")
        assert.deepEqual(cleared.accepted.find(entry => entry.call === retryCall.id)?.result, retry);
      return scoped;
    });
    assert.equal(reviewed, true);
    const retained = f.store.get(id).acceptances!;
    assert.ok(retained.some(entry => entry.call === firstCall.id));
    if (replacement !== "failed") assert.ok(retained.some(entry => entry.call === retryCall.id));
    assert.deepEqual(f.store.get(id).decision, { ...decision, answer });
  });
}

test("owner resume links a request from an ordinary block to its accepted call", async t => {
  const { f, id, run } = await startedRun(t, true);
  await run.execute(stage => stage === "Apply" ? { result: blocked, decision: question } : proceed(stage));
  completedRun(run);
  const accepted = run.history.calls[1];
  assert.equal(run.history.calls.length, 2);
  const decision = (await f.api.status("parent", id))!.decision!;
  const answer = "Use the fixture";
  f.api.answer("parent", id, f.store.get(id).args.attempt, decision.id, answer);
  await f.api.resume("parent", id);
  const next = await phaseRun(f, id);
  const { cleared } = await next.open("Review");
  assert.ok("clearance" in cleared);
  assert.deepEqual(cleared.answers, [{
    id: decision.id, answer, kind: question.kind, planRevision: false, fromRequest: accepted.id,
  }]);
  assert.deepEqual(cleared.accepted.find(entry => entry.call === accepted.id)?.requested, question);
});

test("the retry of a block that asked no question fails: no decision is recorded and both pieces of evidence remain", async t => {
  const { f, id, run } = await startedRun(t);
  let applies = 0;
  await assert.rejects(run.execute((stage) => {
    if (stage === "Apply" && ++applies === 1) return { ...blocked, evidence: "first report", retryable: true };
    if (stage === "Apply") return { fail: "retry crashed" };
    return proceed(stage);
  }), /retry crashed/);
  stopRun(run, "retry crashed");
  const status = (await f.api.status("parent", id))!;
  assert.equal(status.decision, undefined);
  assert.equal(status.callError, "retry crashed");
  assert.match((status.latest?.result as { evidence: string }).evidence, /first report/);
  assert.equal(f.dispatches.length, 1);
});

test("retry clearance is pending while the earlier worker settles and then granted", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(clean);
  const first = await run.open("Apply");
  Object.assign(first.call, {
    result: stockPhaseResult(await first.phase({ action: "result", result: { ...blocked, retryable: true } })),
    status: "succeeded", finishedAt: Date.now(),
  });
  const retry = run.spawn("Apply");
  f.hooks.backgroundTasks = worker => ({ backgroundTasks: worker === first.thread ? [unsettledTask] : [] });
  const before = f.store.get(id);
  const waiting = await retry.phase({ action: "begin", roots: [workspace.checkout] });
  assert.ok("pending" in waiting && waiting.pending);
  assert.deepEqual(f.store.get(id), before);
  assert.equal(f.store.get(id).clearance?.call, first.call.id);
  delete f.hooks.backgroundTasks;
  const granted = await retry.phase({ action: "begin", roots: [workspace.checkout] });
  assert.ok("clearance" in granted && granted.clearance);
  const [step] = f.store.get(id).automatic!;
  assert.deepEqual([step.kind, step.call, step.worker], ["blocked-retry", retry.call.id, retry.thread]);
  assert.match(step.reason, /reported blocked/);
  await retry.opened();
  await retry.phase({ action: "result", result: done });
  assert.deepEqual(f.store.get(id).applied, domainEvidence);
});

test("retry clearance waits for a replaced earlier worker of the accepted block with queued work", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(clean);
  const first = await run.open("Apply");
  Object.assign(first.call, {
    result: stockPhaseResult(await first.phase({ action: "result", result: { ...blocked, retryable: true } })),
    status: "succeeded", finishedAt: Date.now(),
  });
  f.workers.set("earlier", { callId: first.call.id, runId: run.history.run.id, archived: true });
  f.hooks.queue = worker => worker === "earlier" ? [{ kind: "retry" }] : [];
  const retry = run.spawn("Apply");
  const before = f.store.get(id);
  const waiting = await retry.phase({ action: "begin", roots: [workspace.checkout] });
  assert.ok("pending" in waiting && waiting.pending);
  assert.match(waiting.reason, new RegExp(`${run.history.run.id}[\\s\\S]*checking worker earlier for call ${first.call.id}`));
  assert.deepEqual(f.store.get(id), before);
  f.hooks.queue = () => [];
  const granted = await retry.phase({ action: "begin", roots: [workspace.checkout] });
  assert.ok("clearance" in granted && granted.clearance);
});

test("retry clearance is denied for a replaced earlier worker with queued work past 10 minutes", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(clean);
  const first = await run.open("Apply");
  Object.assign(first.call, {
    result: stockPhaseResult(await first.phase({ action: "result", result: { ...blocked, retryable: true } })),
    status: "succeeded", finishedAt: Date.now(),
  });
  f.store.update(f.store.get(id), v => { v.latest!.at = Date.now() - 11 * 60_000; });
  f.workers.set("earlier", { callId: first.call.id, runId: run.history.run.id, archived: true });
  f.hooks.queue = worker => worker === "earlier" ? [{ kind: "retry" }] : [];
  const retry = run.spawn("Apply");
  const before = f.store.get(id);
  await assert.rejects(retry.phase({ action: "begin", roots: [workspace.checkout] }),
    new RegExp(`Retry clearance denied[\\s\\S]*${run.history.run.id}[\\s\\S]*checking worker earlier for call ${first.call.id}`));
  assert.deepEqual(omitRefusal(f.store.get(id)), before);
  assert.match(f.store.get(id).beginRefusal!.error, /Retry clearance denied/);
});

test("retry clearance is granted when a replaced earlier worker has an empty queue", async t => {
  const { f, run } = await startedRun(t);
  await (await run.begin("Review"))(clean);
  const first = await run.open("Apply");
  Object.assign(first.call, {
    result: stockPhaseResult(await first.phase({ action: "result", result: { ...blocked, retryable: true } })),
    status: "succeeded", finishedAt: Date.now(),
  });
  f.workers.set("earlier", { callId: first.call.id, runId: run.history.run.id, archived: true });
  const granted = await run.spawn("Apply").phase({ action: "begin", roots: [workspace.checkout] });
  assert.ok("clearance" in granted && granted.clearance);
});

test("retry clearance is denied once the earlier worker is unsettled past 10 minutes", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(clean);
  const first = await run.open("Apply");
  Object.assign(first.call, {
    result: stockPhaseResult(await first.phase({ action: "result", result: { ...blocked, retryable: true } })),
    status: "succeeded", finishedAt: Date.now(),
  });
  f.store.update(f.store.get(id), v => { v.latest!.at = Date.now() - 11 * 60_000; });
  f.hooks.backgroundTasks = worker => ({ backgroundTasks: worker === first.thread ? [unsettledTask] : [] });
  const retry = run.spawn("Apply");
  const before = f.store.get(id);
  await assert.rejects(retry.phase({ action: "begin", roots: [workspace.checkout] }),
    /Retry clearance denied[\s\S]*not proven settled within 10 minutes of block acceptance/);
  assert.deepEqual(omitRefusal(f.store.get(id)), before);
});

test("a denied retry that ends with a stock-only blocked result still records the first block's decision once", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(clean);
  const block = await run.open("Apply");
  block.call.result = stockPhaseResult(await block.phase({ action: "result", result: { ...blocked, evidence: "first report", retryable: true }, decision: question }));
  block.call.status = "succeeded";
  f.hooks.backgroundTasks = worker => ({ backgroundTasks: worker === block.thread ? [unsettledTask] : [] });
  const retry = run.spawn("Apply");
  await retry.phase({ action: "begin", roots: [workspace.checkout] });
  f.store.update(f.store.get(id), v => { v.latest!.at = Date.now() - 11 * 60_000; });
  await assert.rejects(retry.phase({ action: "begin", roots: [workspace.checkout] }), /Retry clearance denied/);
  // The retry reports blocked straight to stock, which Loop never accepted.
  Object.assign(retry.call, { status: "succeeded", result: { ...blocked, evidence: "stock only" } });
  Object.assign(run.history.run, { status: "succeeded", phase: "Apply" });
  const { decision } = (await f.api.status("parent", id))!;
  assert.equal(decision?.question, question.question);
  assert.match(decision!.evidence, /First blocked report: [^\n]*first report/);
  assert.equal((await f.reload().status("parent", id))!.decision?.id, decision!.id);
  delete f.hooks.backgroundTasks;
  await assert.rejects(f.api.resume("parent", id), /Answer the pending decision/);
  assert.equal(f.dispatches.length, 1);
});

test("history and settlement checks accept an explicit block followed by its replacement, including after a reload", async t => {
  const { f, id, run } = await startedRun(t);
  const stages: string[] = [];
  let applies = 0;
  await run.execute((stage) => {
    stages.push(stage);
    return stage === "Apply" && ++applies === 1 ? { ...blocked, retryable: true } : proceed(stage);
  });
  Object.assign(run.history.run, { status: "succeeded", phase: "Archive" });
  assert.deepEqual(stages, ["Review", "Apply", "Apply", "Verify", "Archive"]);
  assert.equal((await f.reload().status("parent", id))!.settlement, undefined);
  const closed = await f.reload().close("parent", id);
  assert.equal(closed.checkoutReleased, true);
});

test("a failed Verify and its failed retry count as one failed Verify for direct entry, including in a later attempt", async t => {
  const { api, h, r, store, workers, dispatches, stock, failed } = failedVerifyFixture(t);
  const addFailedRetry = (history: History, id: string) => {
    history.calls.push({ ...failed, runId: history.run.id, id: id + "-call", childThreadId: id, status: "failed", error: "retry failed" });
    workers.set(id, { callId: id + "-call", runId: history.run.id });
    Object.assign(history.run, { status: "failed", error: "retry failed", phase: "Verify" });
  };
  addFailedRetry(h, "verify-retry");
  const status = (await api.status(r.owner, r.id))!;
  assert.equal(status.recovery?.kind, "verify-only");
  assert.match(String(status.recovery?.command), /resume .* --verify-only/);
  const first = (await api.resume(r.owner, r.id, true))!;
  assert.equal(dispatches[0].entry, "verify");
  const firstHistory = await stock.history(first.workflowId!);
  firstHistory.calls.push({ ...failed, runId: firstHistory.run.id, id: "direct-a-call", childThreadId: "direct-a" });
  workers.set("direct-a", { callId: "direct-a-call", runId: firstHistory.run.id });
  addFailedRetry(firstHistory, "direct-b");
  const statusAfter = (await api.status(r.owner, r.id))!;
  assert.equal(statusAfter.recovery?.kind, "verify-only");
  const second = (await api.resume(r.owner, r.id, true))!;
  assert.notEqual(second.workflowId, first.workflowId);
  assert.deepEqual(dispatches.map(args => args.entry), ["verify", "verify"]);
  assert.deepEqual(dispatches[1].prior, store.get(r.id).latest!.result);
});

test("direct Verify findings go to repair and a fresh Verify before Archive, with a retry inside the attempt", async t => {
  const { api, h, r, store, hooks, stock, workers, dispatches, failed, reload } = failedVerifyFixture(t);
  hooks.prepare = () => ({ id: "prepared", destination: "archive", verified: domainEvidence });
  const resumed = (await api.resume(r.owner, r.id))!;
  const saved = store.get(r.id);
  assert.equal(saved.args.entry, "verify");
  assert.ok(saved.skills.Apply && saved.skills.Verify, "direct Verify resolves the Apply skill for repair");
  assert.ok(saved.args.phaseModels?.Apply);
  const successor = await stock.history(resumed.workflowId!);
  const phases: string[] = [];
  let verifies = 0;
  const script = Object.getPrototypeOf(async () => {}).constructor(
    "args", "agent", "phase", workflowSource.slice(workflowSource.indexOf("const text =")));
  await script(dispatches[0], async (prompt: string, { phase }: { phase: "Verify" | "Apply" | "Archive" }) => {
    phases.push(phase);
    const child = "direct-" + phases.length + "-" + phase;
    const call = { ...failed, phase, id: child + "-call", runId: successor.run.id, childThreadId: child, status: "running", error: null };
    successor.calls.push(call);
    successor.run.phase = phase;
    workers.set(child, { callId: call.id, runId: successor.run.id });
    const input = { phase, handoff: r.id, attempt: resumed.attempt };
    const clearance = await api.phase(child, { ...input, action: "begin", roots: [workspace.checkout] });
    assert.ok("clearance" in clearance && clearance.clearance, phases.join(","));
    if (phase === "Archive") {
      call.status = "succeeded";
      return archiveBlock;
    }
    const skill = clearance.skill!;
    await api.phase(child, { ...input, action: "opened" });
    const result = phase === "Verify"
      ? [finding, { ...blocked, retryable: true }, clean][verifies++]
      : done;
    if (phase === "Apply") assert.ok(JSON.stringify(clearance).includes(issue.location), "the repair clearance delivers the findings");
    call.result = stockPhaseResult(await api.phase(child, { ...input, action: "result", result }));
    call.status = "succeeded";
    return call.result;
  }, () => {});
  assert.deepEqual(phases, ["Verify", "Apply", "Verify", "Verify", "Archive"]);
  assert.ok(store.get(r.id).assessed);
  const steps = (await api.status(r.owner, r.id))!.automaticSteps;
  assert.deepEqual(steps.map(step => step.kind), ["verify-repair", "blocked-retry"]);
  assert.match(steps[0].reason, /Direct Verify findings/);
  Object.assign(successor.run, { status: "succeeded", error: null });
  assert.equal((await reload().status(r.owner, r.id))!.automaticSteps.length, 2);
  assert.equal((await reload().status(r.owner, r.id))!.settlement, undefined);
  // Resume ancestry accepts the direct Verify run that repaired and retried.
  assert.ok((await reload().resume(r.owner, r.id))?.workflowId);
  void h;
});

test("a stop decision on repeated findings in a direct Verify ends at the progress limit", async () => {
  const { calls, outcome } = await trace("verify", [finding, done, { ...finding, stop: true }], undefined, { prior: done });
  assert.deepEqual(calls.map(({ stage }) => stage), ["Verify", "Apply", "Verify"]);
  assert.equal(outcome.kind, "blocked");
  assert.match(outcome.reason, /insufficient progress/);
  const clean = await trace("verify", [finding, done, { ...finding, evidence: "changed", findings: [{ ...issue, location: "other.ts:1" }] }, done, { ...finding, kind: "clean", findings: [] }, done], undefined, { prior: done });
  assert.deepEqual(clean.calls.map(({ stage }) => stage), ["Verify", "Apply", "Verify", "Apply", "Verify", "Archive"]);
});

test("the evidence record reaches later attempts and calls with match flags and survives a reload", async t => {
  const { f, id, run } = await startedRun(t);
  const applied = { ...done, evidence: "Apply notes", checks: ["focused regression passed"] };
  const revision = { ...question, kind: "scope" as const, planRevision: true };
  await run.execute((stage) => stage === "Verify" ? { result: blocked, decision: revision } : stage === "Apply" ? applied : proceed(stage));
  run.cancel();
  const stored = f.store.get(id).evidence!;
  assert.deepEqual(Object.keys(stored).sort(), ["Apply", "Review", "Verify"]);
  assert.deepEqual([stored.Apply.attempt, stored.Apply.full, stored.Apply.meaning], [f.store.get(id).args.attempt, domainEvidence.full, domainEvidence.meaning]);
  const decision = f.store.get(id).decision!;
  f.api.answer("parent", id, f.store.get(id).args.attempt, decision.id, "Revise the plan");
  await f.reload().resume("parent", id);
  const next = f.dispatches.at(-1)!;
  assert.equal(next.entry, "revise");
  assert.deepEqual(next.evidence, stored);
  assert.equal((next.evidence!.Apply.result as { evidence: string }).evidence, "Apply notes");

  const second = await phaseRun(f, id);
  const seen: { stage: string; prompt: string; evidence: { phase: string; attempt: string; match: { meaning: boolean; full: boolean } }[] }[] = [];
  let verifies = 0;
  await second.execute((stage, prompt, cleared) => {
    assert.ok("clearance" in cleared);
    seen.push({ stage, prompt, evidence: cleared.accepted.filter(entry => entry.call === cleared.evidence[entry.phase]) });
    if (stage === "Revise") f.snapshots.value = { ...domainEvidence, full: "revised", meaning: "revised plan" };
    if (stage === "Verify" && ++verifies === 1) return { ...blocked, retryable: true };
    return proceed(stage);
  });
  assert.deepEqual(seen.map(({ stage }) => stage), ["Revise", "Review", "Apply", "Verify", "Verify", "Archive"]);
  for (const { prompt } of seen) assertNoDuplicatedContext(prompt);
  const flags = (index: number, phase: string) => seen[index].evidence.find(entry => entry.phase === phase)!;
  // Revise ran on the inputs the Apply result was accepted on. Review and Apply ran on the revised plan.
  assert.deepEqual(flags(0, "Apply").match, { meaning: true, full: true });
  assert.deepEqual(flags(1, "Apply").match, { meaning: false, full: false });
  assert.equal(flags(0, "Apply").attempt, stored.Apply.attempt);
  // A Verify retry after an Apply accepted in the same attempt receives that Apply entry from clearance.
  const retry = flags(4, "Apply");
  assert.equal(retry.attempt, f.store.get(id).args.attempt);
  assert.deepEqual(retry.match, { meaning: true, full: true });
});

test("a worker still finishing its reporting turn is settling progress until the window passes", async t => {
  const { api, r, h, hooks } = closeFixture(t, "Verify");
  const events = lifecycleEvents("child");
  const started = events.slice(0, 3);
  hooks.lifecycle = id => id === "child" ? started : undefined;
  h.run.finishedAt = Date.now() - 1000;
  let status = (await api.status(r.owner, r.id))!;
  assert.deepEqual(status.settling, { run: h.run.id, call: "call", worker: "child", since: h.run.finishedAt });
  assert.equal(status.settlement, undefined);
  // The same read advances once the turn completes.
  hooks.lifecycle = id => id === "child" ? events : undefined;
  status = (await api.status(r.owner, r.id))!;
  assert.equal(status.settling, undefined);
  assert.equal(status.settlement, undefined);
  // After 10 minutes the existing blocker shows.
  hooks.lifecycle = id => id === "child" ? started : undefined;
  h.run.finishedAt = Date.now() - 11 * 60_000;
  status = (await api.status(r.owner, r.id))!;
  assert.equal(status.settling, undefined);
  assert.match(status.settlement!, /call.*terminal outcome for turn spawn-turn/);
  // Conflicting lifecycle evidence shows the blocker immediately.
  h.run.finishedAt = Date.now() - 1000;
  hooks.lifecycle = id => id === "child" ? [...events, { ...events[3], id: "second-terminal", seq: 5 }] : undefined;
  status = (await api.status(r.owner, r.id))!;
  assert.equal(status.settling, undefined);
  assert.match(status.settlement!, /conflicting terminal outcome for turn spawn-turn/);
});

test("a started turn with no provider session yet is settling, not a blocker", async t => {
  const { api, r, h, hooks } = closeFixture(t, "Verify");
  const [requested, started] = lifecycleEvents("child");
  hooks.lifecycle = id => id === "child" ? [requested, { ...started, data: {} }] : undefined;
  h.run.finishedAt = Date.now() - 1000;
  const status = (await api.status(r.owner, r.id))!;
  assert.deepEqual(status.settling, { run: h.run.id, call: "call", worker: "child", since: h.run.finishedAt });
  assert.equal(status.settlement, undefined);
});

test("an active worker with no background task is settling inside the window and a blocker after it", async t => {
  const { api, r, h, hooks } = closeFixture(t, "Verify");
  const active = (id: string) => id === "child" ? { status: "running", runtime: { displayStatus: "running" } } : {};
  hooks.listed = hooks.thread = active;
  h.run.finishedAt = Date.now() - 1000;
  let status = (await api.status(r.owner, r.id))!;
  assert.equal(status.settling?.worker, "child");
  assert.equal(status.settling?.call, "call");
  assert.equal(status.settlement, undefined);
  // A background task keeps the existing blocker.
  hooks.listed = id => id === "child" ? { ...active(id), activity: { activeBackgroundAgentCount: 0, activeBackgroundCommandCount: 1, activeWorkflowCount: 0 } } : {};
  hooks.backgroundTasks = () => ({ backgroundTasks: [unsettledTask] });
  status = (await api.status(r.owner, r.id))!;
  assert.equal(status.settling, undefined);
  assert.match(status.settlement!, /task-1/);
  hooks.listed = active;
  delete hooks.backgroundTasks;
  h.run.finishedAt = Date.now() - 11 * 60_000;
  status = (await api.status(r.owner, r.id))!;
  assert.equal(status.settling, undefined);
  assert.match(status.settlement!, /not settled \(running\/running\)/);
});

// Review approves in-scope revisions: automatic plan revisions and Review's scope classification.
const planRevision = { question: "Reword task 2?", evidence: "Task 2 cannot pass as written", consequence: "Task 2 gets new wording", kind: "scope" as const, planRevision: true };

test("Review and Revise prompts carry the scope criteria and the revise rules", async () => {
  const { calls } = await trace("review", [finding, done, scoped, done, clean, done]);
  const [review, revise] = [calls[0].prompt, calls[1].prompt];
  assert.match(review, /clean verdict must also set scope to within-scope or beyond-scope and give scopeReason/);
  assert.match(review, /approved proposal \(its Why and What Changes, plus acceptance criteria named in the design or tasks\) and the recorded owner answers/);
  assert.match(review, /Owner constraints count only where the approved plan or a recorded owner answer states them/);
  assert.doesNotMatch(review, /brief/i);
  assert.doesNotMatch(revise, /brief/i);
  assert.match(review, /named acceptance criterion changes[^\n]*added or dropped[^\n]*write scope widens[^\n]*contradicts a recorded owner answer/);
  assert.match(review, /When unsure, report beyond-scope/);
  assert.match(revise, /offers alternatives, choose one that keeps the approved plan's named acceptance criteria/);
  assert.match(revise, /observed plan edit, keep, rewrite or undo it, and say which in the result/);
  assert.doesNotMatch(calls[3].prompt, /scope to within-scope/);
});

test("a clean Review after a revision needs a scope classification and a first Review does not", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(clean);
  await (await run.begin("Apply"))(blocked, planRevision);
  await (await run.begin("Revise"))(done);
  const review = await run.open("Review");
  const result = (value: object) => review.phase({ action: "result", result: value as typeof clean });
  await assert.rejects(result(clean), /requires scope.*scopeReason/);
  await assert.rejects(result({ ...clean, scope: "within-scope" }), /requires scope.*scopeReason/);
  assert.equal(f.store.get(id).reviewedDecision, undefined);
  await result(scoped);
  const saved = f.store.get(id);
  assert.equal(saved.reviewedDecision, saved.decision!.id);
  assert.equal((saved.latest!.result as { scope?: string }).scope, "within-scope");
});

for (const drift of ["meaning", "mainSpecs"] as const) test("accepted Apply done with " + drift + " drift routes to Revise before Verify", async t => {
  const { f, id, run } = await startedRun(t, true);
  const stages: TestStage[] = [];
  let drifted = false;
  const outcome = await run.execute((stage, prompt, cleared) => {
    stages.push(stage);
    if (stage === "Apply" && !drifted) {
      drifted = true;
      f.snapshots.value = { ...domainEvidence, [drift]: "different", full: "changed" };
    }
    // Revise gets the observed difference as a finding through clearance, with no owner answer.
    if (stage === "Revise") {
      assert.ok("clearance" in cleared);
      const observed = drift === "meaning" ? "reviewed meaning plan, observed different" : "reviewed main specs specs, observed different";
      const apply = cleared.accepted.find(entry => entry.call === cleared.evidence.Apply)!;
      assert.deepEqual(apply.result, done);
      assert.match(JSON.stringify(apply.blocker), new RegExp(observed));
      assert.ok(!prompt.includes(observed));
      assert.equal(JSON.stringify(cleared).split(observed).length - 1, 1);
      assert.deepEqual(cleared.revision, {
        id: f.store.get(id).decision!.id,
        fromBlocker: apply.call,
        question: f.store.get(id).decision!.question,
        consequence: f.store.get(id).decision!.consequence,
      });
      assert.deepEqual(cleared.answers, []);
    }
    return proceed(stage);
  });
  assert.deepEqual(stages, ["Review", "Apply", "Revise", "Review", "Apply", "Verify", "Archive"]);
  assert.equal(outcome.kind, "blocked");
  const saved = f.store.get(id);
  assert.equal(saved.decision?.answer, undefined);
  assert.equal(saved.reviewedDecision, saved.decision!.id);
  assert.equal(saved.autoRevisions, 1);
});

test("Review sees a criterion removed by Revise, the outstanding Verify finding and no simulated answer", async t => {
  const { f, id, run } = await startedRun(t, true);
  const changeDir = realpathSync(mkdtempSync(join(tmpdir(), "revision-plan-")));
  t.after(() => rmSync(changeDir, { recursive: true, force: true }));
  const proposal = "## Why\nSupport automated callers.\n## What Changes\nAdd JSON output.\n";
  const criterion = "Without --json the greeting must remain plain text.";
  const design = "## Acceptance\nReturn a JSON object with --json.\n";
  writeFileSync(join(changeDir, "proposal.md"), proposal);
  writeFileSync(join(changeDir, "design.md"), design + criterion);
  f.hooks.approvedPlan = () => approvedPlan({ ...workspace, changeDir });
  await (await run.begin("Review"))(clean);
  await (await run.begin("Apply"))(done);
  await (await run.begin("Verify"))(finding);
  await (await run.begin("Apply"))(blocked, planRevision);
  const revise = await run.begin("Revise");
  writeFileSync(join(changeDir, "design.md"), design);
  f.snapshots.value = { ...domainEvidence, meaning: "revised", full: "revised" };
  await revise(done);
  const { cleared, phase } = await run.open("Review");
  assert.ok("clearance" in cleared);
  const view = cleared;
  assert.equal(readFileSync(join(changeDir, "design.md"), "utf8"), design);
  assert.deepEqual(view.approved, [
    { path: "design.md", content: design + criterion },
    { path: "proposal.md", content: proposal },
  ]);
  assert.equal(view.rechecks?.Verify?.verdict, view.evidence.Verify);
  assert.deepEqual(view.accepted.find(a => a.call === view.evidence.Verify)?.result, f.store.get(id).evidence!.Verify!.result);
  assert.deepEqual(view.answers, []);
  const submitted = { ...beyond, scopeReason: "Removed plain-text compatibility" };
  const receipt = stockPhaseResult(await phase({ action: "result", result: submitted }));
  assert.deepEqual(receiptRoute(receipt), { kind: "clean", retryable: false, reroute: false, stop: true });
  assert.deepEqual(f.store.get(id).latest?.result, submitted);
  const decision = f.store.get(id).decision!;
  assert.match(decision.question, /Removed plain-text compatibility/);
  assert.equal(decision.answer, undefined);
  assert.ok(!decision.automatic);
  const review = run.history.calls.at(-1)!;
  Object.assign(review, { status: "succeeded", result: receipt });
  await assert.rejects(run.open("Apply"), /Phase gate|decision|requires/i);
});

test("the replacement's eligible revision governs over the first routine question", async t => {
  const { f, id, run } = await startedRun(t, true);
  const stages: TestStage[] = [];
  let applies = 0;
  const first = { ...blocked, evidence: "First worker could not finish this assignment", retryable: true };
  const revision = { ...blocked, evidence: "Use the same criteria with a new plan", retryable: true };
  const request = { ...planRevision, evidence: "The replacement identified a constraint in the approved task" };
  await run.execute((stage, prompt, cleared) => {
    stages.push(stage);
    if (stage === "Apply" && ++applies === 1) return { result: first, decision: question };
    if (stage === "Apply" && applies === 2) return { result: revision, decision: request };
    if (stage === "Revise") {
      assert.ok("clearance" in cleared);
      const delivered = JSON.stringify(cleared);
      for (const value of [request.evidence, first.evidence, revision.evidence, request.question, request.consequence]) {
        assert.ok(!prompt.includes(value));
        assert.equal(delivered.split(value).length - 1, 1, value);
      }
      assert.deepEqual(cleared.answers, []);
      const [, firstCall, replacementCall] = run.history.calls;
      assert.deepEqual(replacementCall.result, receiptOf(f.store.get(id)));
      assert.deepEqual(receiptRoute(replacementCall.result), { kind: "blocked", retryable: false, reroute: true, stop: false });
      assert.equal(cleared.evidence.Apply, replacementCall.id);
      const firstEntry = cleared.accepted.find(entry => entry.call === firstCall.id)!;
      const replacementEntry = cleared.accepted.find(entry => entry.call === replacementCall.id)!;
      assert.deepEqual(firstEntry.result, first);
      assert.deepEqual(firstEntry.requested, question);
      assert.deepEqual(replacementEntry.result, revision);
      assert.deepEqual(replacementEntry.requested, request);
      assert.deepEqual(replacementEntry.match, { meaning: true, full: true });
      assert.deepEqual(replacementEntry.blocker, { kind: "revision", fromRequest: replacementCall.id, firstBlock: firstCall.id });
      assert.deepEqual(cleared.revision, { id: f.store.get(id).decision!.id, fromRequest: replacementCall.id });
      assert.ok(f.store.get(id).decision!.evidence.includes(first.evidence));
      assert.ok(f.store.get(id).decision!.evidence.includes(revision.evidence));
    }
    return proceed(stage);
  });
  assert.deepEqual(stages, ["Review", "Apply", "Apply", "Revise", "Review", "Apply", "Verify", "Archive"]);
  const saved = f.store.get(id);
  assert.deepEqual(saved.acceptances?.find(entry => entry.reroute)?.result, revision);
  assert.equal(saved.autoRevisions, 1);
  assert.equal((await f.api.status("parent", id))?.decision, undefined);
  assert.deepEqual(saved.answers ?? [], []);
});

test("a plan revision in prose only reroutes nothing", async t => {
  const { f, id, run } = await startedRun(t, true);
  await (await run.begin("Review"))(clean);
  const accepted = stockPhaseResult(await (await run.open("Apply")).phase({ action: "result",
    result: { ...blocked, evidence: "A plan revision is needed: reword task 2" } })) as { reroute?: string };
  assert.equal(accepted.reroute, undefined);
  assert.equal(f.store.get(id).decision, undefined);
  assert.equal(f.store.get(id).autoRevisions, undefined);
});

test("a Repair plan revision reroutes through Revise, Review, Apply and Verify in the same run", async t => {
  const { f, id, run } = await startedRun(t, true);
  const stages: TestStage[] = [];
  let applies = 0, verifies = 0;
  const outcome = await run.execute(stage => {
    stages.push(stage);
    if (stage === "Verify") return ++verifies === 1 ? finding : clean;
    if (stage === "Apply" && ++applies === 2) return { result: blocked, decision: planRevision };
    return proceed(stage);
  });
  assert.deepEqual(stages, ["Review", "Apply", "Verify", "Apply", "Revise", "Review", "Apply", "Verify", "Archive"]);
  assert.equal(outcome.kind, "blocked");
  const saved = f.store.get(id);
  assert.equal(saved.autoRevisions, 1);
  assert.equal(saved.reviewedDecision, saved.decision!.id);
  // The Verify checker keeps its round across the reroute: it ended clean, so its progress is closed.
  assert.equal(saved.progress?.Verify, undefined);
});

test("advance keeps each checker's progress and ordinary resume starts fresh rounds", async t => {
  const progress = { Verify: { rounds: 3, fingerprint: "input-hash", repaired: true } };
  const kept = await acceptedRevision(t);
  kept.f.store.update(kept.f.store.get(kept.id), v => { v.progress = structuredClone(progress); });
  completedRun(kept.run);
  await kept.f.api.advance("parent", kept.run.history.run.id);
  assert.deepEqual(kept.f.store.get(kept.id).progress, progress);
  assert.equal(kept.f.store.get(kept.id).args.entry, "revise");
  const reset = await acceptedRevision(t);
  reset.f.store.update(reset.f.store.get(reset.id), v => { v.progress = structuredClone(progress); });
  completedRun(reset.run);
  await reset.f.api.resume("parent", reset.id);
  assert.equal(reset.f.store.get(reset.id).progress, undefined);
});

test("the third plan revision request is an owner decision and the run stops at Apply", async t => {
  const { f, id, run } = await startedRun(t, true);
  const first = { ...blocked, evidence: "Initial report before the first revision", retryable: true };
  const replacement = { ...blocked, evidence: "Replacement report requesting the first revision" };
  const request = { ...planRevision, evidence: "Scope request from the replacement" };
  const reviews = [
    { ...scoped, evidence: "Review verdict for the first revision", scopeReason: "The first revision preserves the criteria" },
    { ...scoped, evidence: "Review verdict for the second revision", scopeReason: "The second revision preserves the criteria" },
  ];
  const drift = "observed changed-main-spec";
  const stages: TestStage[] = [];
  let applies = 0, review = 0;
  const outcome = await run.execute(stage => {
    stages.push(stage);
    if (stage === "Review") return review++ === 0 ? clean : reviews[review - 2];
    if (stage !== "Apply") return proceed(stage);
    if (++applies === 1) return first;
    if (applies === 2) return { result: replacement, decision: request };
    if (applies === 3) {
      f.snapshots.value = { ...domainEvidence, mainSpecs: "changed-main-spec", full: "changed-inputs" };
      return done;
    }
    // Both earlier revisions leave the recent acceptance window before the third request is recorded.
    f.store.update(f.store.get(id), v => {
      const filler = v.acceptances![0];
      v.acceptances!.push(...Array.from({ length: 48 }, (_, index) => ({
        ...filler, call: "fixture-revision-history-" + index, result: scoped,
      })));
    });
    return { result: blocked, decision: planRevision };
  });
  assert.deepEqual(stages, ["Review", "Apply", "Apply", "Revise", "Review", "Apply", "Revise", "Review", "Apply"]);
  assert.equal(outcome.kind, "blocked");
  const saved = f.store.get(id);
  assert.equal(saved.autoRevisions, 2);
  assert.equal(saved.decision?.automatic, undefined);
  assert.equal(saved.decision?.answer, undefined);
  const ownerDecision = (await f.api.status("parent", id))!.decision!;
  assert.deepEqual(ownerDecision, saved.decision);
  const priorEvidence = [request.evidence, drift, ...reviews.flatMap(result => [result.evidence, result.scopeReason])];
  for (const value of [planRevision.evidence, ...priorEvidence]) assert.ok(ownerDecision.evidence.includes(value), value);
  completedRun(run);
  const answer = "Proceed with the third revision";
  await assert.rejects(f.api.resume("parent", id), /Answer the pending decision/);
  f.api.answer("parent", id, saved.args.attempt, saved.decision!.id, answer);
  await f.reload().resume("parent", id);
  const successor = await phaseRun(f, id);
  await successor.execute((stage, prompt, cleared) => {
    if (stage !== "Revise") return proceed(stage);
    assert.ok("clearance" in cleared);
    for (const value of [planRevision.evidence, ...priorEvidence, first.evidence, replacement.evidence, answer]) {
      assert.ok(!prompt.includes(value));
      assert.equal(JSON.stringify(cleared).split(value).length - 1, 1, value);
    }
    const calls = run.history.calls.map(call => call.id);
    const [firstRevision, secondRevision] = saved.automatic!.filter(step => step.kind === "plan-revision");
    assert.ok(firstRevision.kind === "plan-revision" && secondRevision.kind === "plan-revision");
    assert.deepEqual(cleared.answers, [{ id: ownerDecision.id, answer, kind: "scope", planRevision: true,
      fromRequest: calls[8], fromReview: calls[7], priorRevisions: [firstRevision.revisionId, secondRevision.revisionId] }]);
    assert.deepEqual(cleared.accepted.find(entry => entry.call === calls[2])?.blocker,
      { kind: "revision", fromRequest: calls[2], firstBlock: calls[1] });
    assert.equal(cleared.priorRevisions && cleared.priorRevisions[firstRevision.revisionId!]?.fromReview, calls[4]);
    assert.equal(cleared.priorRevisions && cleared.priorRevisions[secondRevision.revisionId!]?.fromBlocker, calls[5]);
    return blocked;
  });
  assert.deepEqual(f.store.get(id).decision, { ...ownerDecision, answer });
});

for (const [name, change, observed] of [
  ["a plan edit made between attempts", { meaning: "edited between attempts", full: "edited" }, "edited between attempts"],
  ["main-spec drift", { mainSpecs: "other-specs", full: "specs-moved" }, "other-specs"],
] as const)
  test(name + " resumes through an automatic revision at Revise, Review, Apply and Verify", async t => {
    const { f, id, run } = await startedRun(t);
    await (await run.begin("Review"))(scoped);
    const apply = await run.begin("Apply");
    await apply(done);
    run.cancel();
    f.snapshots.value = { ...domainEvidence, ...change };
    await f.api.resume("parent", id);
    const saved = f.store.get(id);
    assert.equal(saved.args.entry, "revise");
    assert.equal(saved.decision?.automatic, true);
    assert.equal(saved.args.revision?.id, saved.decision!.id);
    assert.equal(saved.args.revisionId, saved.decision!.id);
    assert.ok(!saved.args.answers?.length && saved.args.decision === undefined);
    assert.match(saved.args.revision!.finding.evidence, new RegExp(observed));
    const second = await phaseRun(f, id);
    const stages: TestStage[] = [];
    await second.execute((stage, prompt, cleared) => {
      stages.push(stage);
      assert.doesNotMatch(prompt, new RegExp(observed));
      if (stage === "Revise") assert.match(JSON.stringify((cleared as unknown as { revision: unknown }).revision), new RegExp(observed));
      if (stage === "Apply") assert.match(prompt, /Revisit affected completed tasks/);
      return proceed(stage);
    });
    assert.deepEqual(stages, ["Revise", "Review", "Apply", "Verify", "Archive"]);
    assert.equal(f.store.get(id).reviewedDecision, saved.decision!.id);
  });

for (const origin of ["worker request", "drift between attempts"] as const)
test(`a beyond-scope Review of an automatic revision from ${origin} resumes with the owner answer`, async t => {
  const { f, id, run: initial } = origin === "worker request" ? await advanceRevision(t) : await startedRun(t, true);
  const revisionEvidence = origin === "worker request" ? planRevision.evidence : "observed between-attempts edit";
  if (origin === "drift between attempts") {
    await (await initial.begin("Review"))(clean);
    await (await initial.begin("Apply"))(done);
    initial.cancel();
    f.snapshots.value = { ...domainEvidence, meaning: "between-attempts edit", full: "edited-inputs" };
    await f.api.resume("parent", id);
  }
  const run = await phaseRun(f, id);
  // One run: Revise, then a Review that rules the revision beyond scope stops it.
  const verdict = { ...beyond, evidence: "Independent Review report on the proposed revision" };
  await run.execute(stage => stage === "Review" ? verdict : proceed(stage));
  completedRun(run);
  const saved = f.store.get(id);
  const automatic = saved.revisedDecision!;
  assert.equal(saved.reviewedDecision, undefined);
  assert.notEqual(saved.decision!.id, automatic);
  assert.equal(saved.decision!.automatic, undefined);
  assert.equal(saved.decision!.answer, undefined);
  assert.match(saved.decision!.question, /Changes a named acceptance criterion/);
  const ownerDecision = (await f.api.status("parent", id))!.decision!;
  assert.deepEqual(ownerDecision, saved.decision);
  assert.ok(ownerDecision.evidence.includes(revisionEvidence));
  run.cancel();
  await assert.rejects(f.api.resume("parent", id), /Answer the pending decision/);
  f.api.answer("parent", id, saved.args.attempt, saved.decision!.id, "Yes, change the criterion");
  await f.api.resume("parent", id);
  const next = f.store.get(id);
  assert.equal(next.args.entry, "revise");
  assert.equal(next.args.decision?.answer, "Yes, change the criterion");
  assert.equal(next.args.revisionId, saved.decision!.id);
  assert.equal(next.args.revision, undefined);
  // Apply is blocked until the answer is revised and a fresh Review clears the plan.
  const second = await phaseRun(f, id);
  const stages: TestStage[] = [];
  await second.execute((stage, prompt, cleared) => {
    stages.push(stage);
    if (stage === "Revise") {
      assert.ok("clearance" in cleared);
      assertNoDuplicatedContext(prompt);
      for (const value of [revisionEvidence, verdict.scopeReason, verdict.evidence, next.args.decision!.answer!]) {
        assert.ok(!prompt.includes(value));
        assert.equal(JSON.stringify(cleared).split(value).length - 1, 1, value);
      }
      const reviewCall = run.history.calls[1].id;
      assert.deepEqual(cleared.answers, [{ id: ownerDecision.id, answer: next.args.decision!.answer,
        kind: undefined, planRevision: true, fromReview: reviewCall, priorRevisions: [automatic] }]);
      assert.deepEqual(cleared.accepted.find(entry => entry.call === reviewCall)?.blocker,
        { kind: "decision", decisionId: ownerDecision.id, fromReview: reviewCall });
      const prior = cleared.priorRevisions && cleared.priorRevisions[automatic];
      if (origin === "worker request") assert.deepEqual(prior, { fromRequest: initial.history.calls[1].id });
      else assert.ok(prior && prior.finding?.evidence.includes(revisionEvidence));
    }
    return proceed(stage);
  });
  assert.deepEqual(stages, ["Revise", "Review", "Apply", "Verify", "Archive"]);
  assert.deepEqual(f.store.get(id).decision, { ...ownerDecision, answer: next.args.decision!.answer });
});

test("Review ruling an owner-answered revision beyond scope records it reviewed with no new decision", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  await (await run.begin("Apply"))(done);
  f.store.update(f.store.get(id), v => {
    const answered = { ...planRevision, id: "owner-revision", answer: "Do it" };
    v.decision = answered;
    v.answers = [answered];
    v.args = { ...v.args, revisionId: "owner-revision" };
    v.revisedDecision = "owner-revision";
  });
  run.history.run.args = JSON.parse(JSON.stringify(f.store.get(id).args));
  const review = await run.open("Review");
  const accepted = stockPhaseResult(await review.phase({ action: "result", result: beyond }));
  assert.equal(receiptRoute(accepted).kind, "clean");
  const saved = f.store.get(id);
  assert.equal(saved.reviewedDecision, "owner-revision");
  assert.equal(saved.decision!.id, "owner-revision");
  assert.equal((saved.latest!.result as { scopeReason?: string }).scopeReason, beyond.scopeReason);
});

test("a rerouted attempt whose final Verify fails live still qualifies for direct Verify", async t => {
  const { f, id } = await advanceRevision(t);
  const run = await phaseRun(f, id);
  await (await run.begin("Revise"))(done);
  await (await run.begin("Review"))(scoped);
  await (await run.begin("Apply"))(done);
  run.fail((await run.open("Verify")).call, "Verify crashed");
  stopRun(run, "Verify crashed");
  const status = (await f.api.status("parent", id))!;
  assert.equal(status.recovery?.kind, "verify-only", JSON.stringify(status.recovery));
  assert.ok(!f.store.get(id).args.answers?.length);
});

test("a direct Verify attempt stops on a Repair plan revision and advance carries it through Revise, Review, Apply and Verify", async t => {
  const { api, h, r, store, hooks, stock, workers, dispatches, failed, reload } = failedVerifyFixture(t);
  hooks.prepare = () => ({ id: "prepared", destination: "archive", verified: domainEvidence });
  const first = (await api.resume(r.owner, r.id))!;
  assert.equal(dispatches[0].entry, "verify");
  async function drive(runId: string, attempt: string, args: typeof dispatches[number],
    respond: (phase: string, prompt: string, revision?: unknown) => { result: object; decision?: typeof planRevision }) {
    const history = await stock.history(runId);
    const phases: string[] = [];
    const prompts: string[] = [];
    const begins: unknown[] = [];
    const script = Object.getPrototypeOf(async () => {}).constructor(
      "args", "agent", "phase", workflowSource.slice(workflowSource.indexOf("const text =")));
    const outcome = await script(args, async (prompt: string, { phase }: { phase: string }) => {
      phases.push(phase);
      prompts.push(prompt);
      const child = runId + "-" + phases.length + "-" + phase;
      const call = { ...failed, phase, id: child + "-call", runId, childThreadId: child, status: "running", error: null };
      history.calls.push(call);
      history.run.phase = phase;
      workers.set(child, { callId: call.id, runId });
      const input = { phase, handoff: r.id, attempt } as { phase: "Revise"; handoff: string; attempt: string };
      const clearance = await api.phase(child, { ...input, action: "begin", roots: [workspace.checkout] });
      assert.ok("clearance" in clearance && clearance.clearance, phases.join(","));
      if (phase === "Archive") { call.status = "succeeded"; return archiveBlock; }
      const skill = clearance.skill;
      if (skill) await api.phase(child, { ...input, action: "opened" });
      const { result, decision } = respond(phase, prompt, (clearance as { revision?: unknown }).revision);
      begins.push(clearance);
      call.result = stockPhaseResult(await api.phase(child, { ...input, action: "result", result: result as typeof clean, decision }));
      call.status = "succeeded";
      return call.result;
    }, () => {});
    Object.assign(history.run, { status: "succeeded", error: null });
    return { phases, prompts, begins, outcome };
  }
  let verifies = 0;
  const stopped = await drive(first.workflowId!, first.attempt, dispatches[0], phase => {
    if (phase === "Verify") return { result: ++verifies === 1 ? finding : clean };
    return { result: blocked, decision: planRevision };
  });
  assert.deepEqual(stopped.phases, ["Verify", "Apply"]);
  assert.equal(stopped.outcome.kind, "blocked");
  assert.equal((stopped.outcome.repair ?? stopped.outcome.applied)?.reroute, undefined);
  const recorded = store.get(r.id);
  assert.equal(recorded.decision?.automatic, true);
  assert.equal(recorded.autoRevisions, 1);
  const status = (await reload().status(r.owner, r.id))!;
  assert.equal(status.decision, undefined);
  assert.equal(status.recovery?.kind, "advance");
  assert.match((status.recovery as { command: string }).command, /advance .* --json$/);
  const resumed = (await reload().advance(r.owner, first.workflowId!))!;
  const args = dispatches.at(-1)!;
  assert.equal(args.entry, "revise");
  assert.equal(args.revision?.id, recorded.decision!.id);
  assert.ok(!args.answers?.length);
  assert.equal(args.decision, undefined);
  const prior = h.run.id;
  assert.notEqual(resumed.workflowId, prior);
  let applies = 0;
  const second = await drive(resumed.workflowId!, resumed.attempt, args, phase => {
    if (phase === "Revise") return { result: done };
    if (phase === "Review") return { result: scoped };
    if (phase === "Apply") applies++;
    return { result: phase === "Verify" ? clean : done };
  });
  assert.deepEqual(second.phases, ["Revise", "Review", "Apply", "Verify", "Archive"]);
  assert.doesNotMatch(second.prompts[0], /Task 2 cannot pass as written/);
  const clearance = second.begins[0] as {
    revision: { id: string; fromRequest: string };
    accepted: { call: string; requested?: unknown }[];
  };
  assert.deepEqual(clearance.revision, { id: recorded.decision!.id, fromRequest: recorded.latest!.call });
  assert.deepEqual(clearance.accepted.find(entry => entry.call === clearance.revision.fromRequest)?.requested, planRevision);
  assert.equal(JSON.stringify(clearance).split(planRevision.evidence).length - 1, 1);
  assert.match(second.prompts[2], /Revisit affected completed tasks/);
  assert.equal(applies, 1);
  assert.equal(store.get(r.id).reviewedDecision, recorded.decision!.id);
});

// Versioned parent advancement uses saved acceptance even when its stock response is lost.
async function acceptedRevision(t: TestContext, lost = false) {
  const { f, id, run } = await startedRun(t, true);
  await (await run.begin("Review"))(clean);
  const apply = await run.open("Apply");
  const accepted = await apply.phase({ action: "result", result: blocked, decision: planRevision });
  if (lost) {
    run.fail(apply.call, "Accepted result response lost");
    const retry = run.spawn("Apply");
    await assert.rejects(retry.phase({ action: "begin", roots: [workspace.checkout] }), /pending/);
    Object.assign(retry.call, { status: "succeeded", result: { receipt: "unrecorded" } });
  } else Object.assign(apply.call, { status: "succeeded", result: stockPhaseResult(accepted) });
  return { f, id, run, accepted };
}
function completedRun(run: Awaited<ReturnType<typeof phaseRun>>) {
  Object.assign(run.history.run, { status: "succeeded", result: run.history.calls.at(-1)?.result });
}

for (const lost of [false, true]) test(`advance recovers an automatic revision with ${lost ? "lost response and refused retry" : "delivered response"}`, async t => {
  const { f, id, run } = await acceptedRevision(t, lost);
  const original = f.store.get(id);
  assert.equal(original.args.coordinatorVersion, 1);
  assert.equal(original.writerEvidence.grants.length, 2);
  const initial = run.history.run.id;
  // Early completion signals cannot dispatch while stock is still running.
  assert.equal((await f.api.advance("parent", initial)).workflowId, initial);
  assert.equal(f.dispatches.length, 1);
  completedRun(run);
  const ready = (await f.reload().status("parent", id))!;
  assert.equal(ready.recovery?.kind, "advance");
  assert.equal(ready.decision, undefined);
  const receipts = await Promise.all([f.api.advance("parent", initial), f.reload().advance("parent", initial)]);
  assert.equal(f.dispatches.length, 2);
  assert.equal(receipts[0].attempt, receipts[1].attempt);
  // One successor enters at Revise and carries the revision as a finding, never as an owner answer.
  const saved = f.store.get(id);
  assert.equal(saved.args.entry, "revise");
  assert.equal(saved.args.revisionId, original.decision!.id);
  assert.ok(!saved.args.answers?.length && saved.args.decision === undefined);
  assert.equal(saved.decision?.answer, undefined);
  const next = await phaseRun(f, id);
  const stages: TestStage[] = [];
  await next.execute((called, prompt) => {
    stages.push(called);
    if (called === "Apply") assert.match(prompt, /Revisit affected completed tasks/);
    return proceed(called);
  });
  assert.deepEqual(stages, ["Revise", "Review", "Apply", "Verify", "Archive"]);
  completedRun(next);
  const before = f.dispatches.length;
  await f.reload().advance("parent", initial);
  assert.equal(f.dispatches.length, before, "an old notice starts nothing");
  assert.equal(f.store.get(id).autoRevisions, 1);
  assert.equal(f.store.get(id).reviewedDecision, original.decision!.id);
});

test("advance holds all evidence until settlement and rejects stale owner controls after succession", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const initial = run.history.run.id;
  const held = f.store.get(id);
  f.hooks.thread = worker => worker.startsWith("worker-") ? { status: "running", runtime: { displayStatus: "running" } } : {};
  const receipt = await f.api.advance("parent", initial);
  assert.match(receipt.settlement!, /not settled/);
  assert.deepEqual(f.store.get(id), held);
  assert.equal(f.dispatches.length, 1);
  delete f.hooks.thread;
  await f.api.advance("parent", initial);
  const successor = f.store.get(id);
  for (const command of ["stop", "close", "resume"] as const)
    await assert.rejects(f.api[command]("parent", initial), /Unknown Loop handoff/);
  assert.deepEqual(f.store.get(id), successor);
  await assert.rejects(f.api.advance("other-parent", initial), /owning parent/);
});

test("advance reconciles an ambiguous successor from its exact completed notice without resubmitting", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const launch = f.stock.launch;
  f.stock.launch = async (...args) => { await launch(...args); throw Error("Acknowledgement lost"); };
  const pending = await f.api.advance("parent", run.history.run.id);
  assert.equal(pending.workflowId, undefined);
  const reserved = f.store.get(id);
  assert.match(pending.submissionDiagnostic!, /Acknowledgement lost/);
  await f.reload().advance("parent", run.history.run.id);
  assert.equal(f.dispatches.length, 2);
  const history = await f.stock.history("stock-" + reserved.args.attempt);
  Object.assign(history.run, { status: "failed", error: "Dispatch failed before worker creation" });
  const reconciled = await f.reload().advance("parent", history.run.id);
  assert.equal(reconciled.workflowId, history.run.id);
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).args.attempt, reserved.args.attempt);
});

test("an owner stop raced with advancement persists before dispatch and denies worker clearance", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const barrier = gate();
  const entered = gate();
  f.hooks.nativeSkill = () => { entered.open(); return barrier.wait; };
  // The existing source selection is reused; block qualification instead.
  f.hooks.version = async () => { entered.open(); await barrier.wait; return "0.52.0"; };
  const advancing = f.api.advance("parent", run.history.run.id);
  await entered.wait;
  await f.api.stop("parent", id);
  barrier.open();
  const stopped = await advancing;
  assert.equal(stopped.workflowId, run.history.run.id);
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).ownerStopped, true);
  await f.reload().advance("parent", run.history.run.id);
  assert.equal(f.dispatches.length, 1);
});

test("an owner stop landing while advance waits for the workspace snapshot persists and only explicit resume restarts", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const barrier = gate();
  const entered = gate();
  const snapshot = f.snapshots.value;
  let paused = false;
  f.hooks.snapshot = async () => {
    if (!paused) { paused = true; entered.open(); await barrier.wait; }
    return snapshot;
  };
  const advancing = f.api.advance("parent", run.history.run.id);
  await entered.wait;
  await f.api.stop("parent", id);
  barrier.open();
  const stopped = await advancing;
  assert.equal(stopped.workflowId, run.history.run.id);
  assert.equal(f.dispatches.length, 1);
  const saved = f.store.get(id);
  assert.equal(saved.ownerStopped, true);
  assert.equal(saved.submission?.state, "bound");
  assert.ok(!saved.predecessor);
  await f.reload().advance("parent", run.history.run.id);
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).ownerStopped, true);
  delete f.hooks.snapshot;
  assert.ok((await f.api.resume("parent", id))?.workflowId);
  assert.equal(f.store.get(id).ownerStopped, undefined);
  assert.equal(f.dispatches.length, 2);
});

test("a delayed advance notice cannot resume a successor another trigger already reserved", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const barrier = gate();
  const entered = gate();
  const snapshot = f.snapshots.value;
  let paused = false;
  f.hooks.snapshot = async () => {
    if (!paused) { paused = true; entered.open(); await barrier.wait; }
    return snapshot;
  };
  const delayed = f.api.advance("parent", run.history.run.id);
  await entered.wait;
  await f.api.advance("parent", run.history.run.id);
  const successor = f.store.get(id).workflowId;
  assert.equal(f.dispatches.length, 2);
  barrier.open();
  await delayed;
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).workflowId, successor);
  assert.equal(f.store.get(id).continuation?.runs.filter(r => r === run.history.run.id).length, 1);
});

test("a delayed advance notice cannot resume a successor that has already settled", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const barrier = gate();
  const entered = gate();
  const snapshot = f.snapshots.value;
  let paused = false;
  f.hooks.snapshot = async () => {
    if (!paused) { paused = true; entered.open(); await barrier.wait; }
    return snapshot;
  };
  const delayed = f.api.advance("parent", run.history.run.id);
  await entered.wait;
  await f.api.advance("parent", run.history.run.id);
  const saved = f.store.get(id);
  assert.equal(f.dispatches.length, 2);
  Object.assign((await f.stock.history(saved.workflowId!)).run, { status: "failed", error: "Workflow failed" });
  barrier.open();
  await delayed;
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).workflowId, saved.workflowId);
  assert.deepEqual(f.store.get(id).continuation, saved.continuation);
});

test("a delayed advance notice cannot resume a settled run started by an explicit resume after a stop", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const barrier = gate();
  const entered = gate();
  const snapshot = f.snapshots.value;
  let paused = false;
  f.hooks.snapshot = async () => {
    if (!paused) { paused = true; entered.open(); await barrier.wait; }
    return snapshot;
  };
  const delayed = f.api.advance("parent", run.history.run.id);
  await entered.wait;
  await f.api.stop("parent", id);
  await f.api.resume("parent", id);
  const saved = f.store.get(id);
  assert.equal(f.dispatches.length, 2);
  Object.assign((await f.stock.history(saved.workflowId!)).run, { status: "failed", error: "Workflow failed" });
  barrier.open();
  await delayed;
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).workflowId, saved.workflowId);
});

async function advanceRevision(t: TestContext) {
  const fixture = await acceptedRevision(t);
  completedRun(fixture.run);
  await fixture.f.api.advance("parent", fixture.run.history.run.id);
  return fixture;
}
async function singleStep(f: ReturnType<typeof harness>, id: string, result: RunResult,
  inspect?: (stage: TestStage, prompt: string) => void) {
  const run = await phaseRun(f, id);
  await run.execute((stage, prompt) => { inspect?.(stage, prompt); return result; });
  completedRun(run);
  return run;
}
async function advanceStep(f: ReturnType<typeof harness>, id: string, result: RunResult) {
  const run = await singleStep(f, id, result);
  return f.api.advance("parent", run.history.run.id);
}

test("stopping an ambiguous reserved successor prevents late-bound writers and further advance", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const launch = f.stock.launch;
  f.stock.launch = async (...args) => {
    await launch(...args);
    await f.api.stop("parent", id);
    throw Error("Acknowledgement lost");
  };
  const pending = await f.api.advance("parent", run.history.run.id);
  assert.equal(pending.workflowId, undefined);
  const reserved = f.store.get(id);
  assert.equal(reserved.ownerStopped, true);
  const late = await f.stock.history("stock-" + reserved.args.attempt);
  Object.assign(late.run, { status: "failed", error: "No worker dispatched" });
  const stopped = await f.reload().advance("parent", late.run.id);
  assert.equal(stopped.workflowId, late.run.id);
  assert.equal(f.store.get(id).submission?.state, "bound");
  assert.equal(f.dispatches.length, 2);
  const successor = await phaseRun(f, id);
  await assert.rejects(successor.open("Revise"), /Wait read-only/);
  assert.equal(f.store.get(id).writerEvidence.grants.length, 2);
});

function acknowledgementDigest(payload: object) {
  function canonical(value: any): any {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    return value;
  }
  return createHash("sha256").update(JSON.stringify(canonical(payload))).digest("hex");
}
// The receipt Loop issues for a saved acceptance, for fixtures that save one without a live worker.
function receiptOf(r: ReturnType<ReturnType<typeof harness>["store"]["get"]>) {
  const accepted = r.latest!;
  const result = accepted.result as { kind: string };
  const route = { kind: result.kind, ...(accepted.retryable && { retryable: true }),
    ...(accepted.reroute && { reroute: accepted.reroute }), ...(accepted.stop && { stop: true }) };
  const digest = acknowledgementDigest({ version: 3, handoff: r.id, attempt: r.args.attempt, run: r.workflowId!,
    call: accepted.call, worker: accepted.child, phase: accepted.phase,
    fingerprint: accepted.fingerprint, result: accepted.result, blocker: accepted.blocker, requested: accepted.requested, route });
  const flags = (route.retryable ? "t" : "") + (route.reroute ? "r" : "") + (route.stop ? "s" : "");
  return { receipt: "loop-rc-v2:" + route.kind + ":" + flags + ":" + digest };
}
test("an explicit unrecorded stock receipt cannot replace missing Loop acceptance", async t => {
  const { f, id } = await advanceRevision(t);
  const run = await phaseRun(f, id);
  const worker = run.spawn("Revise");
  Object.assign(worker.call, { status: "succeeded", result: { receipt: "unrecorded" } });
  completedRun(run);
  const saved = f.store.get(id);
  const count = f.dispatches.length;
  const receipt = await f.api.advance("parent", run.history.run.id);
  assert.equal(receipt.recovery, undefined);
  assert.deepEqual(f.store.get(id), saved);
  assert.equal(f.dispatches.length, count);
});

// Start without a brief or mode flag, and without a Propose phase.
test("start takes an optional change and rejects the removed options without a host call", async () => {
  const starts: unknown[] = [];
  const cli = loopCommand({ start: async (_owner: string, input: unknown) => { starts.push(input); return { started: true }; } } as never);
  const ctx = { threadId: "parent" } as Parameters<typeof cli>[1];
  for (const [argv, option] of [[["start", "--brief", "x"], "brief"], [["start", "--from-existing-plan"], "from-existing-plan"]] as const) {
    const refused = await cli(argv as unknown as string[], ctx);
    assert.equal(refused.exitCode, 1);
    assert.match(refused.stderr!, option === "brief" ? /bb openspec-loop prepare/ : new RegExp("Unknown option '--" + option + "'"));
  }
  const usage = await cli(["start", "one", "two"], ctx);
  assert.equal(usage.exitCode, 1);
  assert.match(usage.stderr!, /bb openspec-loop start \[<change>\] \[--store <id>\] \[--checkout <path>\]/);
  assert.deepEqual(starts, []);
  assert.equal((await cli(["start", "--json"], ctx)).exitCode, 0);
  assert.equal((await cli(["start", "named", "--store", "s", "--json"], ctx)).exitCode, 0);
  assert.deepEqual(starts, [
    { store: undefined, checkout: undefined },
    { change: "named", store: "s", checkout: undefined },
  ]);
  assert.ok(!("change" in (starts[0] as object)));
});

test("a bare start reserves the only active change, replays, and refuses zero or several without a reservation", async t => {
  const { api, store, dispatches } = harness(t);
  const first = (await api.start("parent", {}))!;
  assert.ok(first.workflowId);
  const record = store.get(first.handoff);
  assert.equal(record.request.change, "feature");
  assert.equal(record.args.change, "feature");
  assert.equal(record.args.entry, "review");
  assert.deepEqual(record.request, { change: "feature" });
  assert.equal("brief" in record.args, false);
  assert.equal((await api.start("parent", {}))?.handoff, first.handoff);
  assert.equal((await api.start("parent", { change: "feature" }))?.handoff, first.handoff);
  assert.equal(dispatches.length, 1);

  for (const [message, count] of [
    ["Several active changes: alpha, beta. Name one.", 0],
    ["No active change. Write the plan in the parent first.", 0],
  ] as const) {
    const fresh = harness(t);
    fresh.hooks.intake = () => ({ error: message, keys: { checkout: workspace.checkout } });
    await assert.rejects(fresh.api.start("parent", {}), new RegExp(message.replace(/[.]/g, "\\.")));
    assert.equal(fresh.store.rows().length, count);
    assert.equal(fresh.dispatches.length, 0);
  }
});

test("a new start for a change with an open handoff returns that handoff", async t => {
  const { api, store } = harness(t);
  const { record } = store.create(target, request);
  assert.equal((await api.start("parent", request))?.handoff, record.id);
  assert.equal((await api.start("parent", {}))?.handoff, record.id);
  assert.equal(store.rows().length, 1);
});

test("a provider without the Propose skill starts and a Propose phase operation is rejected", async t => {
  const { api, hooks, store } = harness(t);
  hooks.nativeSkill = ({ name }) => name === "openspec-propose" ? null : { name, path: "/" + name, digest: "abc" };
  const started = (await api.start("parent", request))!;
  assert.ok(started.workflowId);
  assert.deepEqual(Object.keys(store.get(started.handoff).skills).sort(), ["Apply", "Revise", "Verify"]);
  const operation = { action: "begin", handoff: "h", attempt: "a", phase: "Propose" };
  assert.equal(phaseInput.safeParse(operation).success, false);
  assert.equal(phaseInput.safeParse({ ...operation, action: "created", phase: "Review" }).success, false);
  assert.equal(phaseInput.safeParse({ ...operation, phase: "Review" }).success, true);
});

test("assignments never mention Propose or the brief", async () => {
  const { calls } = await trace("review", [finding, done, scoped, done, clean, done, clean, done]);
  assert.ok(calls.length);
  for (const { prompt } of calls) {
    const directions = prompt.split("\n").filter(line => !line.startsWith("Assignment ")).join("\n");
    assert.doesNotMatch(directions, /Propose/);
    assert.doesNotMatch(directions, /brief/i);
  }
  assert.match(calls[0].prompt, /Independently check the entire plan against the applicable canonical requirements/);
  assert.match(calls[0].prompt, /Owner constraints count only where the approved plan or a recorded owner answer states them/);
});

test("resume refuses a handoff whose pinned change directory is missing or changed, and it still reports and closes", async t => {
  const { api, store, dispatches, hooks, publish, bindFixture } = harness(t);
  const { record } = store.create(target, request);
  const h = publish(record.id, "Review");
  bindFixture(record.id);
  h.run.status = h.calls[0].status = "cancelled";
  hooks.identity = () => null;
  const before = store.get(record.id);
  await assert.rejects(api.resume("parent", record.id),
    /pinned change directory is missing or changed\. Close it with bb openspec-loop close .* and start again once the change exists\./);
  assert.equal(dispatches.length, 0);
  assert.deepEqual(store.get(record.id), before);
  assert.equal((await api.status("parent", record.id))?.handoff, record.id);
  assert.equal((await api.close("parent", record.id)).disposition, "owner-closed");
  hooks.identity = () => "admitted";
});

test("resume refuses a handoff whose change directory was replaced", async t => {
  const { api, store, dispatches, hooks, publish, bindFixture } = harness(t);
  const { record } = store.create(target, request);
  const h = publish(record.id, "Review");
  bindFixture(record.id);
  h.run.status = h.calls[0].status = "cancelled";
  hooks.identity = () => "replaced";
  const before = store.get(record.id);
  await assert.rejects(api.resume("parent", record.id), /pinned change directory is missing or changed/);
  assert.equal(dispatches.length, 0);
  assert.deepEqual(store.get(record.id), before);
  hooks.identity = () => "admitted";
});

const day = 24 * 60 * 60 * 1000;
const backdate = (db: ReturnType<typeof harness>["db"], id: string, age: number, field = "closedAt") =>
  db.prepare(`UPDATE workflow_handoffs SET body=json_set(body,'$.${field}',?) WHERE id=?`).run(Date.now() - age, id);
// Closes a handoff by each of the four transactions.
function closeBy(f: ReturnType<typeof harness>, how: "abandon" | "close" | "release" | "resolve", owner: string) {
  const ws = { ...workspace, checkout: "/" + owner, changeDir: workspace.changeDir + owner };
  const { record } = f.store.create({ ...target, owner, workspace: ws }, { ...request, change: owner });
  if (how === "abandon") f.store.abandon(record.id, owner, record.args.attempt);
  else if (how === "close") {
    const bound = f.store.update(record, (v) => { v.workflowId = "run-" + owner; });
    void bound;
    f.store.close(f.store.get(record.id), owner, { phase: null, child: null });
  } else {
    f.store.update(record, (v) => {
      v.workflowId = "run-" + owner;
      v.intent = { id: owner, workspace: ws } as NonNullable<typeof v.intent>;
      if (how === "release") v.outcome = { kind: "success", intentId: owner } as NonNullable<typeof v.outcome>;
      else v.inspection = { kind: "inspect", intentId: owner, observation: "seen" } as unknown as NonNullable<typeof v.inspection>;
    });
    if (how === "release") f.store.release(f.store.get(record.id));
    else f.store.resolve(f.store.get(record.id), owner, "seen");
  }
  return record.id;
}

test("each closing transaction records closedAt", (t) => {
  const f = harness(t);
  for (const how of ["abandon", "close", "release", "resolve"] as const) {
    const before = Date.now();
    const id = closeBy(f, how, how);
    const row = f.store.get(id);
    assert.equal(row.closed, true, how);
    assert.ok(row.closedAt! >= before && row.closedAt! <= Date.now(), how);
  }
});

test("retention deletes closed handoffs after 30 days on reopen and on create, and keeps the rest", (t) => {
  const f = harness(t);
  const old = closeBy(f, "abandon", "old"), recent = closeBy(f, "abandon", "recent"), later = closeBy(f, "abandon", "later");
  const { record: openOld } = f.store.create({ ...target, owner: "open" }, { ...request, change: "open" });
  backdate(f.db, openOld.id, 31 * day, "reservedAt");
  backdate(f.db, old, 31 * day);
  backdate(f.db, recent, 29 * day);
  backdate(f.db, later, 31 * day);
  openHandoffs(f.db);
  assert.throws(() => f.store.get(old), /Unknown Loop handoff/);
  assert.ok(f.store.get(recent));
  assert.ok(f.store.get(openOld.id));
  // The same row is deleted by create when it is already open.
  assert.throws(() => f.store.get(later), /Unknown Loop handoff/);
  const again = closeBy(f, "abandon", "again");
  backdate(f.db, again, 31 * day);
  f.store.create({ ...target, owner: "next", workspace: { ...workspace, checkout: "/next", changeDir: workspace.changeDir + "next" } }, { ...request, change: "next" });
  assert.throws(() => f.store.get(again), /Unknown Loop handoff/);
});

test("retention keeps a closed handoff that an archive hold references", (t) => {
  const f = harness(t);
  const id = closeBy(f, "abandon", "held");
  f.db.prepare("INSERT INTO workflow_archive_holds VALUES (?,?,?,?)").run("host", "/root", id, "intent");
  backdate(f.db, id, 31 * day);
  openHandoffs(f.db);
  assert.ok(f.store.get(id));
});

test("a pruned handoff and its run ID report unknown and submit nothing", async (t) => {
  const f = harness(t);
  const { record } = f.store.create(target, request);
  f.store.update(record, (v) => { v.workflowId = "run-gone"; });
  f.store.close(f.store.get(record.id), record.owner, { phase: null, child: null });
  backdate(f.db, record.id, 31 * day);
  openHandoffs(f.db);
  for (const method of ["status", "close", "resume"] as const)
    for (const id of [record.id, "run-gone"])
      await assert.rejects(f.api[method](record.owner, id), /Unknown Loop handoff/, method);
  assert.deepEqual(f.dispatches, []);
});

test("the archive gate still fails when a peer closeout is followed by pruning", async (t) => {
  const f = harness(t);
  const { api, store, publish, hooks, db } = f;
  const ws = { ...workspace, checkout: "/gate", changeDir: workspace.changeDir + "gate" };
  const { record: r } = store.create({ ...target, owner: "gate", workspace: ws }, { ...request, change: "gate" });
  const h = publish(r.id, "Archive");
  store.update(r, (v) => {
    v.workflowId = h.run.id;
    v.verified = verifiedEvidence;
    v.assessed = { id: "gate", workspace: ws, invocation: ["archive", "gate"], verified: domainEvidence } as NonNullable<typeof v.assessed>;
  });
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Archive" as const };
  await api.phase("child", { ...scope, action: "begin", roots: [ws.checkout, ws.planningRoot] });
  hooks.gate = async () => {
    const id = closeBy(f, "release", "peer");
    const peerRow = store.get(id);
    // Same host and planning root as the gate's handoff.
    assert.equal(peerRow.workspace.planningRoot, ws.planningRoot);
    backdate(db, id, 31 * day);
    openHandoffs(db);
    assert.throws(() => store.get(id), /Unknown Loop handoff/);
    return true;
  };
  await assert.rejects(api.phase("child", { ...scope, action: "authorize", pid: 4321 }), /Peer closeout changed/);
  assert.equal((db.prepare("SELECT count(*) AS n FROM workflow_archive_holds").get() as { n: number }).n, 0);
});

test("a closed handoff does not block a new start, and status without an ID returns the newest", async (t) => {
  const f = harness(t);
  const first = await f.api.start("parent", request);
  assert.ok(first);
  const closed = f.store.get(first.handoff);
  f.store.update(closed, (v) => { v.workflowId = "run-first"; });
  f.store.close(f.store.get(closed.id), "parent", { phase: null, child: null });
  const status = await f.api.status("parent");
  assert.equal(status?.handoff, closed.id);
  const second = await f.api.start("parent", request);
  assert.ok(second && second.handoff !== closed.id);
  assert.equal((await f.api.status("parent"))?.handoff, second.handoff);
  assert.equal(f.store.open().length, 1);
});

const agreedBrief = "Deliver the agreed outcome, preserve existing behavior and verify both accepted outputs.";
async function prepared(f: ReturnType<typeof harness>, options = request, brief = agreedBrief, existingPlan = false) {
  const p = await f.api.prepare("parent", options, brief, existingPlan);
  assert.ok(p && "preparation" in p);
  return p;
}

test("preparation protects parent planning without admitting a plan or dispatching a workflow", async t => {
  const f = harness(t);
  f.hooks.intake = ({ identify }) => identify ? { workspace, change: request.change }
    : { error: "No active plan. Write the plan in the parent first.", keys: workspace };
  await assert.rejects(f.api.start("parent", request), /No active plan/);
  assert.equal(f.store.preparations().length, 0);
  f.reads.length = 0;
  const p = await prepared(f);
  assert.equal(p.change, request.change);
  assert.equal(p.preparation, true);
  assert.equal(p.checkoutReleased, false);
  assert.equal(p.brief, agreedBrief);
  assert.deepEqual(p.workspace, workspace);
  assert.equal(f.reads.includes("planning"), true);
  assert.equal(f.reads.includes("nativeSkill"), false);
  assert.deepEqual(f.store.rows(), []);
  assert.deepEqual(f.dispatches, []);
  await assert.rejects(f.api.start("parent", request), /No active plan/);
  assert.equal(f.store.preparation(p.id)?.promoted, undefined);
  assert.equal(f.store.activePreparation("parent")?.id, p.id);
});

test("interrupted preparation survives reload, pins its first observed directory and rejects replacement", async t => {
  const f = harness(t);
  let identity: string | null = null;
  f.hooks.planning = () => ({ workspace, identity });
  const first = await prepared(f);
  identity = "first-directory";
  const replay = await f.reload().prepare("parent", request, agreedBrief);
  assert.ok(replay && "preparation" in replay);
  assert.equal(replay.id, first.id);
  assert.equal(replay.reservedAt, first.reservedAt);
  assert.equal(replay.planIdentity, identity);
  await assert.rejects(f.api.prepare("parent", request, "different agreed brief"), /different brief/);
  identity = "replacement-directory";
  await assert.rejects(prepared(f), /different brief or workspace/);
  await assert.rejects(f.api.start("parent", request), /changed during admission/);
  assert.equal(f.dispatches.length, 0);
  assert.equal(f.store.preparation(first.id)?.planIdentity, "first-directory");
});

test("ordinary start fully admits and atomically promotes a preparation once, and prepare replays the active delivery", async t => {
  const f = harness(t);
  const p = await prepared(f);
  const [a, b] = await Promise.all([f.api.start("parent", request), f.api.start("parent", request)]);
  assert.equal(a?.handoff, p.id);
  assert.equal(b?.handoff, p.id);
  assert.equal((await f.api.start("parent", request))?.workflowId, a?.workflowId);
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.dispatches[0].entry, "review");
  assert.equal("brief" in f.dispatches[0], false);
  assert.equal(f.store.preparation(p.id)?.promoted, true);
  assert.equal(f.store.activePreparation("parent"), undefined);
  assert.equal(f.store.get(p.id).args.entry, "review");
  const replay = await f.api.prepare("parent", request, agreedBrief);
  assert.ok(replay && "handoff" in replay);
  assert.equal(replay.workflowId, a?.workflowId);
  assert.throws(() => f.api.release("parent", p.id), /promoted/);
});

test("preparation status is passive and release is owner-only, idempotent and preserves the record", async t => {
  const f = harness(t);
  const p = await prepared(f);
  const cli = loopCommand(f.api);
  const ctx = { threadId: "parent" } as Parameters<typeof cli>[1];
  f.reads.length = 0;
  const inspected = await cli(["status", p.id, "--json"], ctx);
  assert.equal(JSON.parse(inspected.stdout!).id, p.id);
  assert.equal(JSON.parse(inspected.stdout!).preparation, true);
  assert.deepEqual(f.reads, []);
  assert.throws(() => f.api.release("sibling", p.id), /owning parent/);
  assert.throws(() => f.api.preparationStatus("sibling", p.id), /owning parent/);
  await assert.rejects(f.api.close("parent", p.id), /Unknown Loop handoff/);
  const released = f.api.release("parent", p.id);
  assert.equal(released.checkoutReleased, true);
  assert.deepEqual(f.api.release("parent", p.id), released);
  assert.equal(f.store.activePreparation("parent"), undefined);
  assert.equal(f.store.preparation(p.id)?.brief, agreedBrief);
  assert.equal(f.dispatches.length, 0);
  assert.deepEqual(f.store.rows(), []);
});

test("preparation pins physical checkout, host, store and parent environment across retry and promotion", async t => {
  const f = harness(t);
  await prepared(f);
  f.hooks.preflight = () => ({ ...workspace, planningRoot: "/remapped", changeDir: "/remapped/openspec/changes/feature" });
  await assert.rejects(prepared(f), /claimed by|workspace changed/);
  await assert.rejects(f.api.start("parent", request), /claimed by|changed during admission/);
  delete f.hooks.preflight;
  f.hooks.environment = () => ({ hostId: "different-host" });
  await assert.rejects(prepared(f), /claimed by|workspace changed/);
  await assert.rejects(f.api.start("parent", request), /claimed by|changed during admission/);
  delete f.hooks.environment;
  await assert.rejects(prepared(f, { ...request, store: "another" } as typeof request), /claimed by/);
  assert.equal(f.dispatches.length, 0);
});

test("closed promoted history cannot shadow a newer parent claim or a fresh preparation", async t => {
  const f = harness(t);
  const first = await prepared(f);
  await f.api.start("parent", request);
  f.store.update(f.store.get(first.id), r => { r.closed = true; r.closedAt = Date.now(); });
  const next = await f.api.start("parent", { change: "another" });
  await assert.rejects(prepared(f), /Parent parent.*claimed by/);
  f.store.update(f.store.get(next!.handoff), r => { r.closed = true; r.closedAt = Date.now(); });
  const fresh = await prepared(f);
  assert.notEqual(fresh.id, first.id);
});

test("a planning failure reports a claim that wins during preflight using the failing store keys", async t => {
  const f = harness(t);
  const remapped = { ...workspace, checkout: "/linked", planningRoot: "/other-store", changeDir: "/other-store/changes/feature" };
  f.hooks.planning = () => {
    f.store.create({ ...target, owner: "sibling", workspace: remapped }, request);
    return { error: "Native partial plan error", keys: remapped };
  };
  await assert.rejects(prepared(f), /claimed by.*owning parent sibling/);
  assert.equal(f.store.preparations().length, 0);
  assert.equal(f.dispatches.length, 0);
});

test("prepare and start reclassify independent-connection races before granting any authority", async t => {
  for (const winner of ["prepare", "start"] as const) {
    const temp = realpathSync(mkdtempSync(join(tmpdir(), "loop-preparation-race-")));
    const file = join(temp, "claims.db");
    const a = harness(t, new Database(file));
    const b = harness(t, new Database(file));
    t.after(() => rmSync(temp, { recursive: true, force: true }));
    const entered = gate();
    const resume = gate();
    a.hooks.planning = async () => { entered.open(); await resume.wait; return { workspace, identity: null }; };
    const competing = prepared(a);
    await entered.wait;
    const won = winner === "prepare"
      ? await b.api.prepare("sibling", request, agreedBrief)
      : await b.api.start("sibling", request);
    assert.ok(won);
    resume.open();
    await assert.rejects(competing, /claimed by.*owning parent sibling/);
    assert.equal(a.dispatches.length, 0);
    await assert.rejects(a.api.start("parent", request), /claimed by.*owning parent sibling/);
    assert.equal(b.dispatches.length, winner === "start" ? 1 : 0);
  }
});

test("release during admission prevents promotion and a concurrent preparation cannot hijack a bare start", async t => {
  const f = harness(t);
  const p = await prepared(f);
  f.hooks.intake = ({ identify }) => {
    if (!identify) f.api.release("parent", p.id);
    return { workspace, change: request.change, ...(!identify && { handoff: target.admitted }) };
  };
  await assert.rejects(f.api.start("parent", request), /changed during admission/);
  assert.equal(f.dispatches.length, 0);
  delete f.hooks.intake;
  const g = harness(t);
  let pending = true;
  g.hooks.intake = async ({ identify }) => {
    if (!identify && pending) { pending = false; await prepared(g); }
    return { workspace, change: request.change, ...(!identify && { handoff: target.admitted }) };
  };
  await assert.rejects(g.api.start("parent", {}), /changed during admission/);
  assert.equal(g.dispatches.length, 0);
  assert.ok(g.store.activePreparation("parent"));
});

test("archive and preparation exclude each other atomically and release cannot erase a crossed archive gate", async t => {
  const f = harness(t);
  const archive = f.store.create(target, request).record;
  const intent = { id: "fixture-intent" } as Parameters<typeof f.store.reserve>[1];
  const linked = { ...workspace, checkout: "/linked", changeDir: "/fixture/openspec/changes/other" };
  const planning = { owner: "sibling", projectId: target.projectId, environmentId: target.environmentId,
    hostId: target.hostId, workspace: linked, request: { change: "other" }, brief: agreedBrief, planIdentity: null };
  const generation = f.store.rootGeneration(archive);
  const p = f.store.prepare(planning, generation);
  assert.throws(() => f.store.reserve(archive, intent, 4321, generation), /Planning preparation/);
  f.store.releasePreparation("sibling", p.id);
  assert.throws(() => f.store.reserve(archive, intent, 4321, generation), /changed.*archive gate/);
  f.store.reserve(archive, intent, 4321, f.store.rootGeneration(archive));
  assert.throws(() => f.store.prepare(planning, f.store.rootGeneration(archive)), /Archive intent/);
  assert.equal(f.store.activePreparation("sibling"), undefined);
});

test("a completed archive crossing preparation preflight invalidates its generation even after hold release", async t => {
  const f = harness(t);
  const otherWorkspace = { ...workspace, checkout: "/linked", changeDir: "/fixture/openspec/changes/other" };
  const other = f.store.create({ ...target, owner: "sibling", workspace: otherWorkspace }, { change: "other" }).record;
  f.hooks.planning = () => {
    const intent = { id: "fixture-intent" } as Parameters<typeof f.store.reserve>[1];
    f.store.reserve(other, intent, 4321, f.store.rootGeneration(other));
    f.store.finish(f.store.get(other.id), { kind: "success", intentId: intent.id } as never);
    f.store.release(f.store.get(other.id));
    return { workspace, identity: null };
  };
  await assert.rejects(prepared(f), /Shared spec root changed/);
  assert.deepEqual(f.store.preparations(), []);
  assert.equal(f.dispatches.length, 0);
});

test("preparation migration preserves old delivery records and retention removes released and dangling promoted rows", async t => {
  const f = harness(t);
  const r = f.store.create(target, request).record;
  const old = JSON.stringify(r);
  f.db.exec("DROP TABLE workflow_preparations");
  const migrated = openHandoffs(f.db);
  assert.equal(JSON.stringify(migrated.get(r.id)), old);
  assert.equal((await f.api.start("parent", request))?.handoff, r.id);
  assert.equal(f.dispatches.length, 0);
  const expired = Date.now() - 31 * 24 * 60 * 60 * 1000;
  for (const [id, state] of [["released", { released: true, releasedAt: expired }], ["promoted", { promoted: true }]] as const) {
    f.db.prepare("INSERT INTO workflow_preparations VALUES (?,?)").run(id, JSON.stringify({
      id, owner: "sibling", hostId: target.hostId, workspace, request, brief: agreedBrief,
      projectId: target.projectId, environmentId: target.environmentId, reservedAt: expired, planIdentity: null, ...state,
    }));
  }
  assert.equal(openHandoffs(f.db).preparations().length, 0);
  assert.equal(JSON.stringify(f.store.get(r.id)), old);
});

test("an uncommitted preparation defeats both prepare and start through a physical checkout alias", async t => {
  for (const operation of ["prepare", "start"] as const) await t.test(operation, async t => {
    const temp = realpathSync(mkdtempSync(join(tmpdir(), "loop-preparation-contention-")));
    const file = join(temp, "claims.db");
    const db = new Database(file);
    const f = harness(t, db);
    db.pragma("journal_mode = WAL");
    const checkout = join(temp, "checkout");
    const alias = join(temp, "alias");
    mkdirSync(checkout);
    await command("git", ["init", "--quiet"], checkout);
    mkdirSync(join(checkout, "openspec", "changes"), { recursive: true });
    mkdirSync(join(checkout, "openspec", "specs"));
    writeFileSync(join(checkout, "openspec", "config.yaml"), "schema: spec-driven\n");
    symlinkSync(checkout, alias, "junction");
    const signals = new Int32Array(new SharedArrayBuffer(3 * Int32Array.BYTES_PER_ELEMENT));
    let contender: Worker | undefined;
    t.after(async () => { await contender?.terminate(); rmSync(temp, { recursive: true, force: true }); });
    f.hooks.environmentPath = () => checkout;
    f.hooks.intake = async ({ identify, ...input }) => ({
      workspace: await resolveWorkspace(input, undefined, undefined, undefined, identify), change: "feature",
    });
    f.hooks.planning = async input => {
      const { resolvePlanningWorkspace } = await import("../src/host-workspace.ts");
      const result = await resolvePlanningWorkspace(input);
      assert.notEqual(Atomics.wait(signals, 0, 0, 15000), "timed-out", "contender must finish preflight");
      return result;
    };
    db.function("hold_preparation", () => {
      Atomics.store(signals, 1, 1);
      Atomics.notify(signals, 1);
      assert.notEqual(Atomics.wait(signals, 2, 0, 15000), "timed-out", "contender must enter SQLite");
    });
    db.exec(`CREATE TEMP TRIGGER hold_preparation AFTER INSERT ON workflow_preparations
      BEGIN SELECT hold_preparation(); END`);
    contender = new Worker(new URL("./fixtures/checkout-contender.ts", import.meta.url), {
      workerData: { file, alias, signals, operation },
    });
    const contention = new Promise<{ error?: string; dispatches: number }>((resolve, reject) => {
      contender!.once("message", resolve);
      contender!.once("error", reject);
      contender!.once("exit", code => reject(new Error("Contender exited without a result: " + code)));
    });
    const [winner, loser] = await Promise.all([prepared(f, { ...request, checkout } as typeof request), contention]);
    assert.ok(loser.error?.includes("claimed by " + winner.id + ", owning parent parent"), loser.error);
    assert.equal(loser.dispatches, 0);
    assert.equal(f.dispatches.length, 0);
    assert.equal(f.store.preparations().length, 1);
    assert.equal(f.store.rows().length, 0);
  });
});

// Stale release at start and the history-free settlement proof.
const unknownRun = (id: string) =>
  new UnknownRun(id, "Stock BB Workflows history failed. bb workflows failed: Unknown workflow run " + id);
function expire(stock: { history: (id: string, complete?: boolean) => Promise<History> }, ids: string[]) {
  const read = stock.history;
  stock.history = async (id, complete) => {
    if (ids.includes(id)) throw unknownRun(id);
    return read(id, complete);
  };
}
// The blocker's owner is "parent". The caller of a start is another parent.
const deleteOwner = (hooks: { thread?: (id: string) => unknown }) => {
  hooks.thread = id => id === "parent" ? { deletedAt: 1 } : undefined;
};
const startOther = (api: { start: (owner: string, request: { change: string }) => Promise<any> }) =>
  api.start("caller", { change: "other" });

test("a start releases a handoff whose run expired and the released handoff reads stale-released", async t => {
  const { api, store, stock, hooks, r, h, dispatches } = closeFixture(t, "Apply");
  expire(stock, [h.run.id]);
  const started = await startOther(api);
  assert.equal(dispatches.length, 1);
  const [step] = started.automaticSteps;
  assert.deepEqual([step.kind, step.released], ["stale-release", r.id]);
  assert.match(step.reason, new RegExp(h.run.id));
  assert.deepEqual(store.get(started.handoff).automatic, [step]);
  const row = store.get(r.id);
  assert.equal(row.closed, true);
  assert.equal(row.staleRelease?.by, "caller");
  assert.equal(row.ownerClosure, undefined);
  const report = await api.status("parent", r.id);
  assert.equal(report?.disposition, "stale-released");
  assert.equal(report?.state, "stale-released");
  assert.equal(report?.checkoutReleased, true);
  assert.equal(report?.phase, "Apply");
  assert.equal(report?.attempt, r.args.attempt);
  assert.deepEqual(report?.latest, r.latest);
  // Late controls behave as on any closed handoff.
  const before = store.get(r.id);
  assert.equal((await api.close("parent", r.id)).disposition, "stale-released");
  assert.equal((await api.resume("parent", r.id))?.disposition, "stale-released");
  await assert.rejects(api.phase("child", { handoff: r.id, attempt: r.args.attempt, phase: "Apply", action: "begin" }));
  assert.deepEqual(store.get(r.id), before);
  assert.equal(dispatches.length, 1);
  assert.equal(hooks.thread, undefined);
});

test("a start releases a handoff whose owner was deleted without reading any run", async t => {
  const { api, store, stock, hooks, r, dispatches } = closeFixture(t, "Apply");
  deleteOwner(hooks);
  stock.history = async () => { throw Error("a deleted owner's runs must not be read"); };
  const started = await startOther(api);
  assert.equal(dispatches.length, 1);
  assert.match(started.automaticSteps[0].reason, /owning parent thread parent was deleted/);
  assert.equal(store.get(r.id).staleRelease?.by, "caller");
});

test("a start surfaces a stale handoff release write failure and keeps the claim", async t => {
  const { api, db, store, hooks, r, dispatches } = closeFixture(t, "Apply");
  deleteOwner(hooks);
  db.exec(`CREATE TRIGGER fail_stale_handoff BEFORE UPDATE ON workflow_handoffs
    WHEN json_extract(NEW.body, '$.staleRelease') IS NOT NULL
    BEGIN SELECT RAISE(ABORT, 'fixture stale handoff release write failure'); END`);

  await assert.rejects(startOther(api), /fixture stale handoff release write failure/);
  assert.deepEqual(store.get(r.id), r);
  assert.equal(dispatches.length, 0);

  db.exec("DROP TRIGGER fail_stale_handoff");
  const started = await startOther(api);
  assert.equal(started.automaticSteps[0].released, r.id);
  assert.equal(store.get(r.id).staleRelease?.by, "caller");
  assert.equal(dispatches.length, 1);
});

test("the caller's own expired handoff is released by its next start", async t => {
  const { api, store, stock, r, h } = closeFixture(t, "Apply");
  expire(stock, [h.run.id]);
  const started = await startOther({ start: (_owner, input) => api.start("parent", input) });
  assert.equal(started.automaticSteps[0].released, r.id);
  assert.equal(store.get(r.id).staleRelease?.by, "parent");
});

test("a blocker with an intent, an archived owner or a history timeout is not stale", async t => {
  const { api, store, stock, hooks, r, h } = closeFixture(t, "Apply");
  const intent = { id: "intent", destination: "/archive/feature" } as NonNullable<typeof r.intent>;
  expire(stock, [h.run.id]);
  store.reserve(r, intent, 4321, store.rootGeneration(r));
  await assert.rejects(startOther(api), /Checkout \/fixture is claimed by/);
  assert.equal(store.get(r.id).closed, undefined);
  assert.ok(store.archiveHold(r.hostId, r.workspace.planningRoot));

  const second = closeFixture(t, "Apply");
  const read = second.stock.history;
  second.stock.history = async (id, complete) => {
    if (complete === undefined) throw Error("history request timed out");
    return read(id, complete);
  };
  await assert.rejects(startOther(second.api), /Checkout \/fixture is claimed by/);
  assert.equal(second.store.get(second.r.id).closed, undefined);

  const third = closeFixture(t, "Apply");
  expire(third.stock, [third.h.run.id]);
  third.hooks.thread = id => id === "parent" ? { archivedAt: 1 } : undefined;
  await assert.rejects(startOther(third.api), /claimed by .*Unarchive it and close or resume the handoff there/);
  assert.equal(third.store.get(third.r.id).closed, undefined);
  assert.equal(hooks.thread, undefined);
});

// Counts the history-free proof's worker and process reads on a fixture.
function countProofReads(f: { hooks: { [method: string]: (input: any) => unknown }; reads: string[] }) {
  const count = { workers: 0 };
  f.hooks.listed = () => { count.workers++; return undefined; };
  const processes = () => f.reads.filter(m => m === "processes" || m === "detached").length;
  const before = processes();
  return { count, processReads: () => processes() - before };
}
const quarantineRecord = { at: 1, reason: "ambiguous-dispatch" as const, missing: ["acknowledged run ID"],
  recheck: { command: "bb openspec-loop status handoff --json",
    instruction: "Recheck with status, or resume explicitly once exact evidence has bound the run." } };

test("a start never releases a quarantined handoff whose run is bound for inspection", async t => {
  const f = closeFixture(t, "Apply");
  f.store.quarantine(f.r.id, v => { v.quarantine = { ...quarantineRecord, restored: { at: 2, evidence: "exact completion notice" } }; });
  expire(f.stock, [f.h.run.id]);
  const proof = countProofReads(f);
  const before = f.store.get(f.r.id);
  await assert.rejects(startOther(f.api), /claimed by .*quarantined \(ambiguous-dispatch\).*status.*resume/s);
  assert.deepEqual(f.store.get(f.r.id), before);
  assert.equal(f.store.get(f.r.id).closed, undefined);
  assert.deepEqual([proof.count.workers, proof.processReads()], [0, 0]);
  assert.equal(f.dispatches.length, 0);
});

test("a start never releases an unbound dispatching or acknowledged resume of a live owner", async t => {
  for (const state of ["dispatching", "acknowledged"] as const) {
    for (const lease of ["expired with a read", "expired without a read", "live"] as const) {
      const { f, held } = await lostResume(t);
      const predecessor = f.r.workflowId!;
      if (state === "acknowledged") {
        const row = f.store.get(f.r.id);
        f.store.submission(row, v => { v.submission!.state = "acknowledged"; v.submission!.runId = "stock-lost"; });
      }
      if (lease !== "live") f.expireLease(f.r.id);
      if (lease === "expired with a read") await f.api.status(f.r.owner, f.r.id);
      expire(f.stock, [predecessor]);
      const proof = countProofReads(f);
      const saved = f.store.get(f.r.id);
      await assert.rejects(startOther(f.api), /Checkout \/fixture is claimed by/);
      assert.deepEqual(f.store.get(f.r.id), saved, state + " " + lease);
      assert.equal(saved.closed, undefined);
      assert.equal(saved.submission?.attempt, held.submission?.attempt);
      assert.deepEqual([proof.count.workers, proof.processReads()], [0, 0]);
    }
  }
});

test("a start releases an ordinary or unbound handoff whose owner was deleted, but never a quarantined one", async t => {
  const q = closeFixture(t, "Apply");
  deleteOwner(q.hooks);
  await startOther(q.api);
  assert.equal(q.store.get(q.r.id).staleRelease?.by, "caller");
  const { f } = await lostResume(t);
  deleteOwner(f.hooks);
  await startOther(f.api);
  assert.equal(f.store.get(f.r.id).staleRelease?.by, "caller");
});

test("a quarantined handoff whose owner was deleted is never stale and runs no proof", async t => {
  const { f, held } = await lostResume(t);
  f.expireLease(held.id);
  await f.reload().status("parent", held.id);
  assert.equal(f.store.get(held.id).quarantine?.reason, "ambiguous-dispatch");
  expire(f.stock, [f.r.workflowId!]);
  deleteOwner(f.hooks);
  const proof = countProofReads(f);
  const before = f.store.get(held.id);
  await assert.rejects(startOther(f.reload()), /claimed by .*quarantined \(ambiguous-dispatch\)/s);
  assert.deepEqual(f.store.get(held.id), before);
  assert.equal(f.store.get(held.id).closed, undefined);
  assert.deepEqual([proof.count.workers, proof.processReads()], [0, 0]);
});

test("a quarantine recorded while the stale-release proof runs stops the release", async t => {
  const f = closeFixture(t, "Apply");
  expire(f.stock, [f.h.run.id]);
  let calls = 0;
  f.hooks.listed = () => {
    if (!calls++) f.store.quarantine(f.r.id, v => { v.quarantine = quarantineRecord; });
    return undefined;
  };
  await assert.rejects(startOther(f.api), /claimed by/);
  assert.ok(calls > 0);
  assert.equal(f.store.get(f.r.id).closed, undefined);
  assert.equal(f.store.get(f.r.id).staleRelease, undefined);
  assert.deepEqual(f.store.get(f.r.id).quarantine, quarantineRecord);
  assert.equal(f.dispatches.length, 0);
});

// A resume whose launch is held on a gate while the clock passes its lease, so a status read quarantines it.
async function gatedResume(t: TestContext) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: clock });
  const f = closeFixture(t);
  const launch = f.stock.launch;
  let open!: (reply: "original" | { rejectedResume: string }) => void;
  const gate = new Promise<"original" | { rejectedResume: string }>(resolve => { open = resolve; });
  let entered!: () => void;
  const reached = new Promise<void>(resolve => { entered = resolve; });
  f.stock.launch = async (...args) => {
    entered();
    const reply = await gate;
    return reply === "original" ? launch(...args) : reply;
  };
  const pending = f.api.resume(f.r.owner, f.r.id);
  await reached;
  const held = f.store.get(f.r.id);
  t.mock.timers.setTime(held.submission!.leaseUntil + 1);
  await f.reload().status(f.r.owner, f.r.id);
  assert.equal(f.store.get(f.r.id).quarantine?.reason, "ambiguous-dispatch");
  return { f, held, open, pending };
}

test("a verified late acknowledgement binds a quarantined resume with restored proof and launches nothing", async t => {
  const { f, held, open, pending } = await gatedResume(t);
  open("original");
  await pending;
  const bound = f.store.get(f.r.id);
  assert.equal(bound.workflowId, "stock-" + held.args.attempt);
  assert.match(bound.quarantine?.restored?.evidence ?? "", /verified acknowledgement of run stock-/);
  assert.equal(f.dispatches.length, 1);
});

test("a definitive rejection of a quarantined resume restores the predecessor and keeps the quarantine", async t => {
  const { f, held, open, pending } = await gatedResume(t);
  open({ rejectedResume: "stock rejected the resume" });
  await pending;
  const restored = f.store.get(f.r.id);
  assert.equal(restored.workflowId, f.r.workflowId);
  assert.equal(restored.quarantine?.reason, "ambiguous-dispatch");
  assert.match(restored.quarantine?.restored?.evidence ?? "", /definitive stock rejection: stock rejected the resume/);
  assert.equal(restored.rejectedResume?.attempt, held.args.attempt);
  assert.equal(f.dispatches.length, 0);
});

test("a failed explicit resume keeps the quarantine and only a committed eligible resume removes it", async t => {
  const { f, held, runId } = await lostResume(t);
  f.expireLease(held.id);
  await f.reload().status(f.r.owner, f.r.id);
  const run = await f.stock.history(runId);
  Object.assign(run.run, { status: "succeeded" });
  await f.reload().advance(f.r.owner, runId);
  // Give the late run the original blocked call, so an eligible resume can settle it.
  run.calls = [{ ...f.h.calls.at(-1)!, id: "late-call", childThreadId: "late-worker" }];
  f.workers.set("late-worker", { callId: "late-call", runId });
  f.store.update(f.store.get(f.r.id), v => { v.latest!.call = "late-call"; });
  const restored = f.store.get(f.r.id).quarantine;
  assert.match(restored?.restored?.evidence ?? "", /exact completion notice/);
  const history = f.stock.history;
  f.stock.history = async () => { throw new Error("history unavailable"); };
  await assert.rejects(f.reload().resume(f.r.owner, f.r.id), /./);
  assert.deepEqual(f.store.get(f.r.id).quarantine, restored);
  f.stock.history = history;
  const launches = f.dispatches.length;
  await f.reload().resume(f.r.owner, f.r.id);
  assert.equal(f.store.get(f.r.id).quarantine, undefined);
  assert.equal(f.dispatches.length, launches + 1);
});

test("a stale blocker that cannot be proven settled keeps its claim and names the blocker", async t => {
  const { api, store, stock, hooks, r, h } = closeFixture(t, "Apply");
  expire(stock, [h.run.id]);
  const before = store.get(r.id);
  for (const [fields, pattern] of [
    [{ status: "running", runtime: { displayStatus: "running" } }, /Worker child for call .* is not settled \(running\/running\)/],
    [{ queuedWork: "queued" }, /Worker child for call .* has queue state queued/],
    [{ hasPendingInteraction: true }, /Worker child for call .* has pending interaction/],
  ] as const) {
    hooks.listed = id => id === "child" ? fields : undefined;
    await assert.rejects(startOther(api), new RegExp("stale .*cannot be proven settled.*" + pattern.source));
    assert.deepEqual(store.get(r.id), before);
  }
  delete hooks.listed;
  hooks.terminals = id => id === "child" ? [{ id: "live-terminal", status: "running" }] : [];
  await assert.rejects(startOther(api), /cannot be proven settled.*live-terminal/);
  delete hooks.terminals;
  assert.deepEqual(store.get(r.id), before);
});

test("an errored worker passes the history-free proof and a deleted worker counts as finished", async t => {
  const { api, store, stock, hooks, r, h, workers } = closeFixture(t, "Apply");
  expire(stock, [h.run.id]);
  hooks.listed = id => id === "child" ? { status: "error", runtime: { displayStatus: "error" } } : undefined;
  // Recorded worker that no longer exists is not listed and is not required.
  store.update(r, row => { row.writerEvidence.grants.push({ run: h.run.id, attempt: r.args.attempt, phase: "Apply", child: "deleted-worker", call: "gone" }); });
  assert.equal(workers.has("deleted-worker"), false);
  const started = await startOther(api);
  assert.equal(started.automaticSteps[0].released, r.id);
});

test("a row that changes during the proof keeps its newer state and the start reports the conflict", async t => {
  const { api, store, stock, hooks, r, h } = closeFixture(t, "Apply");
  expire(stock, [h.run.id]);
  let changed = false;
  hooks.listed = () => {
    if (!changed) { changed = true; store.update(store.get(r.id), row => { row.checks = ["changed during proof"]; }); }
    return undefined;
  };
  await assert.rejects(startOther(api), /Checkout \/fixture is claimed by/);
  assert.equal(store.get(r.id).closed, undefined);
  assert.deepEqual(store.get(r.id).checks, ["changed during proof"]);
});

test("a detached process blocks release at start until it is gone", async t => {
  const { api, store, stock, hooks, r, h } = closeFixture(t, "Apply");
  expire(stock, [h.run.id]);
  let live = true;
  hooks.detached = (input: { roots: string[]; since: number }) => {
    assert.deepEqual(input.roots.sort(), [r.workspace.changeDir, r.workspace.checkout].sort());
    assert.equal(input.since, r.reservedAt);
    return live ? [{ pid: 4242, command: "sleep 600", path: r.workspace.checkout }] : [];
  };
  await assert.rejects(startOther(api), /Detached process requires settlement on host: pid:4242 sleep 600 in \/fixture/);
  assert.equal(store.get(r.id).closed, undefined);
  hooks.detached = () => { throw Error("lsof unavailable"); };
  await assert.rejects(startOther(api), /Cannot scan for detached processes on host: .*lsof unavailable/);
  assert.equal(store.get(r.id).closed, undefined);
  live = false;
  hooks.detached = () => [];
  assert.equal((await startOther(api)).automaticSteps[0].released, r.id);
});

test("ordinary close keeps the claim while a detached process works in the checkout", async t => {
  const { api, store, hooks, r } = closeFixture(t, "Apply");
  hooks.detached = () => [{ pid: 4242, command: "nohup build", path: r.workspace.changeDir }];
  await assert.rejects(api.close("parent", r.id), /Detached process requires settlement on host: pid:4242 nohup build/);
  assert.equal(store.get(r.id).closed, undefined);
  hooks.detached = () => [];
  assert.equal((await api.close("parent", r.id)).disposition, "owner-closed");
});

test("two stale blockers in a row are released by one start, and the first unreleasable one stops it", async t => {
  const { api, store, hooks, r } = closeFixture(t, "Apply");
  // A second handoff in another checkout claims the change directory that the start needs.
  const changeDir = "/fixture/openspec/changes/other";
  const second = store.create({ ...target, owner: "parent-two", workspace: { checkout: "/other", planningRoot: "/other", changeDir } },
    { change: "other" }).record;
  hooks.preflight = () => ({ checkout: "/fixture", planningRoot: "/fixture", changeDir });
  hooks.thread = id => id === "parent" || id === "parent-two" ? { deletedAt: 1 } : undefined;
  hooks.detached = ({ roots }: { roots: string[] }) =>
    roots.includes("/other") ? [{ pid: 9, command: "hold", path: "/other" }] : [];
  await assert.rejects(startOther(api), /Detached process requires settlement on host: pid:9/);
  assert.equal(store.get(second.id).closed, undefined);
  hooks.detached = () => [];
  const started = await startOther(api);
  assert.deepEqual(started.automaticSteps.map((step: { kind: string }) => step.kind), ["stale-release", "stale-release"]);
  assert.deepEqual(started.automaticSteps.map((step: { released: string }) => step.released).sort(), [r.id, second.id].sort());
  assert.equal(store.get(r.id).closed, true);
  assert.equal(store.get(second.id).closed, true);
});

test("a stale preparation is released only for a deleted owner and a clean detached scan", async t => {
  const f = harness(t);
  const { api, store, hooks } = f;
  const prep = (await api.prepare("parent", request, "agreed brief")) as { id: string };
  hooks.thread = id => id === "parent" ? { archivedAt: 1 } : undefined;
  await assert.rejects(startOther(api), /claimed by .*Unarchive it and release the preparation there/);
  hooks.thread = () => undefined;
  await assert.rejects(startOther(api), /claimed by/);
  assert.equal(store.preparation(prep.id)?.released, undefined);
  deleteOwner(hooks);
  hooks.detached = () => [{ pid: 7, command: "worker", path: "/fixture" }];
  await assert.rejects(startOther(api), /Detached process requires settlement on host: pid:7/);
  assert.equal(store.preparation(prep.id)?.released, undefined);
  hooks.detached = () => [];
  const started = await startOther(api);
  assert.deepEqual([started.automaticSteps[0].kind, started.automaticSteps[0].released], ["stale-release", prep.id]);
  const released = store.preparation(prep.id)!;
  assert.equal(released.released, true);
  assert.equal(released.staleRelease?.by, "caller");
});

test("a start surfaces a stale preparation release write failure and keeps the claim", async t => {
  const f = harness(t);
  const { api, db, store, hooks, dispatches } = f;
  const { id } = await prepared(f);
  const saved = store.preparation(id)!;
  const generation = store.rootGeneration(saved);
  deleteOwner(hooks);
  db.exec(`CREATE TRIGGER fail_stale_preparation BEFORE UPDATE ON workflow_preparations
    WHEN json_extract(NEW.body, '$.staleRelease') IS NOT NULL
    BEGIN SELECT RAISE(ABORT, 'fixture stale preparation release write failure'); END`);

  await assert.rejects(startOther(api), /fixture stale preparation release write failure/);
  assert.deepEqual(store.preparation(id), saved);
  assert.equal(store.rootGeneration(saved), generation);
  assert.equal(dispatches.length, 0);

  db.exec("DROP TRIGGER fail_stale_preparation");
  const started = await startOther(api);
  assert.equal(started.automaticSteps[0].released, id);
  assert.equal(store.preparation(id)?.staleRelease?.by, "caller");
  assert.equal(dispatches.length, 1);
});

test("a changed preparation keeps its claim when the stale-release scan returns", async t => {
  const f = harness(t);
  const { api, store, hooks, dispatches } = f;
  const { id } = await prepared(f);
  const saved = store.preparation(id)!;
  deleteOwner(hooks);
  hooks.detached = () => {
    store.prepare({ ...saved, planIdentity: "first-directory" }, store.rootGeneration(saved), saved);
    return [];
  };

  await assert.rejects(startOther(api), /Checkout \/fixture is claimed by/);
  assert.deepEqual(store.preparation(id), { ...saved, planIdentity: "first-directory" });
  assert.equal(dispatches.length, 0);
});

test("an unbound handoff of a live owner is never stale", async t => {
  const f = harness(t);
  f.store.create(target, request);
  await assert.rejects(startOther(f.api), /claimed by/);
});

test("close of a handoff whose bound run expired uses the history-free proof", async t => {
  const { api, store, stock, hooks, r, h } = closeFixture(t, "Apply");
  expire(stock, [h.run.id]);
  hooks.listed = id => id === "child" ? { status: "running", runtime: { displayStatus: "running" } } : undefined;
  await assert.rejects(api.close("parent", r.id), /Worker child for call .* is not settled/);
  assert.equal(store.get(r.id).closed, undefined);
  delete hooks.listed;
  const closed = await api.close("parent", r.id);
  assert.equal(closed.disposition, "owner-closed");
  assert.equal(closed.ownerClosure?.phase, null);
  assert.match(closed.ownerClosure?.reason ?? "", /expired from Workflows/);
  assert.equal(store.get(r.id).staleRelease, undefined);
});

test("an expired predecessor still checks the bound run, and a run behind an unknown middle run is exempt", async t => {
  const { api, store, stock, r, original, middle, bound, historyReads } = await resumedCloseFixture(t);
  const read = stock.history;
  const ids = (h: History) => h.run.id;
  // The bound run is readable behind an unknown predecessor, so its corrective-send and retry coverage still applies.
  expire(stock, [ids(original)]);
  bound.calls[0].providerRetryAttempts = 1;
  await assert.rejects(api.close(r.owner, r.id), /Cannot verify settlement history for run .*Cannot account for every worker or retry/);
  assert.equal(store.get(r.id).closed, undefined);
  bound.calls[0].providerRetryAttempts = 0;
  historyReads.length = 0;
  stock.history = read;
  // An unknown middle run exempts the readable run behind it, which the walk cannot reach.
  expire(stock, [ids(middle)]);
  historyReads.length = 0;
  const closed = await api.close(r.owner, r.id);
  assert.equal(closed.disposition, "owner-closed");
  assert.ok(!historyReads.includes(ids(original)));
});

test("an expired predecessor lets a settled bound run close", async t => {
  const { api, stock, r, original } = await resumedCloseFixture(t);
  expire(stock, [original.run.id]);
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
});

test("a non-terminal run Workflows still knows fails the history-free proof", async t => {
  const { api, store, stock, r, original, bound } = await resumedCloseFixture(t);
  expire(stock, [original.run.id]);
  bound.run.status = "running";
  await assert.rejects(api.close(r.owner, r.id), /Stock run .* is running/);
  assert.equal(store.get(r.id).closed, undefined);
});

test("the history-free proof lists archived workers and a running one blocks release", async t => {
  const { api, store, stock, hooks, r, h, workers } = closeFixture(t, "Apply");
  expire(stock, [h.run.id]);
  workers.set("archived-worker", { runId: "unrelated", callId: "other", archived: true });
  hooks.listed = id => id === "archived-worker" ? { status: "running", runtime: { displayStatus: "running" } } : undefined;
  await assert.rejects(startOther(api), /cannot be proven settled.*Worker archived-worker for call other is not settled \(running\/running\)/);
  assert.equal(store.get(r.id).closed, undefined);
  hooks.listed = id => id === "archived-worker" ? { activity: { activeBackgroundAgentCount: 0, activeBackgroundCommandCount: 1, activeWorkflowCount: 0 } } : undefined;
  hooks.backgroundTasks = () => ({ backgroundTasks: [{ itemId: "t1", taskType: "local_bash", description: "Watch build" }] });
  await assert.rejects(startOther(api), /archived-worker.*t1 \(Watch build\)/);
});

test("a stale-released handoff is retained for 30 days and then deleted", async t => {
  const { api, store, db, stock, r, h } = closeFixture(t, "Apply");
  expire(stock, [h.run.id]);
  await startOther(api);
  const closedAt = store.get(r.id).closedAt!;
  assert.ok(closedAt > 0);
  const age = (days: number) => db.prepare("UPDATE workflow_handoffs SET body=json_set(body,'$.closedAt',?) WHERE id=?")
    .run(Date.now() - days * 24 * 60 * 60 * 1000, r.id);
  age(29);
  assert.equal(openHandoffs(db).get(r.id).staleRelease?.by, "caller");
  age(31);
  assert.throws(() => openHandoffs(db).get(r.id), /Unknown Loop handoff/);
});

const liveTask = { itemId: "suite", taskType: "local_bash", description: "Full unit suite" };

test("a result is refused while the worker's own background tasks run, and recorded once they exit", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const run = await phaseRun(f, id);
  await (await run.begin("Review"))(clean);
  const { phase, thread } = await run.open("Apply");
  let tasks = [liveTask];
  f.hooks.backgroundTasks = worker => ({ backgroundTasks: worker === thread ? tasks : [] });
  const refusal = await phase({ action: "result", result: blocked });
  assert.deepEqual(refusal, { accepted: false, correction: {
    action: "result", tasks: [{ id: "suite", description: "Full unit suite" }], instruction: (refusal as any).correction.instruction } });
  assert.match((refusal as any).correction.instruction, /Wait for them to exit inside this call, or stop them/);
  assert.equal(f.store.get(id).decision, undefined);
  assert.equal(f.store.get(id).applied, undefined);
  tasks = [];
  await phase({ action: "result", result: done });
  assert.deepEqual(f.store.get(id).applied, domainEvidence);
});

test("a blocked result after the worker's tasks are gone is retried once as before", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const run = await phaseRun(f, id);
  await (await run.begin("Review"))(clean);
  const { phase, thread } = await run.open("Apply");
  f.hooks.backgroundTasks = worker => ({ backgroundTasks: worker === thread ? [liveTask] : [] });
  assert.equal((await phase({ action: "result", result: blocked }) as any).accepted, false);
  f.hooks.backgroundTasks = () => ({ backgroundTasks: [] });
  const transient = { ...blocked, evidence: "Dependency temporarily unavailable", retryable: true };
  const accepted = stockPhaseResult(await phase({ action: "result", result: transient }));
  assert.deepEqual(f.store.get(id).latest?.result, transient);
  assert.equal(f.store.get(id).latest?.retryable, true);
  assert.deepEqual(accepted, receiptOf(f.store.get(id)));
});

test("a live background agent refuses a Review clean result", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const run = await phaseRun(f, id);
  const { phase, thread } = await run.open("Review");
  f.hooks.backgroundTasks = worker => ({ backgroundTasks: worker === thread
    ? [{ itemId: "agent", taskType: "local_agent", description: "Check results" }] : [] });
  const refusal = await phase({ action: "result", result: clean }) as any;
  assert.equal(refusal.accepted, false);
  assert.deepEqual(refusal.correction.tasks, [{ id: "agent", description: "Check results" }]);
  f.hooks.backgroundTasks = () => ({ backgroundTasks: [] });
  assert.equal(receiptRoute(stockPhaseResult(await phase({ action: "result", result: clean }))).kind, "clean");
});

test("a failed task listing accepts the result as before", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const run = await phaseRun(f, id);
  await (await run.begin("Review"))(clean);
  const { phase, call } = await run.open("Apply");
  f.hooks.backgroundTasks = () => { throw Error("list failed"); };
  call.result = stockPhaseResult(await phase({ action: "result", result: done }));
  call.status = "succeeded";
  assert.deepEqual(f.store.get(id).applied, domainEvidence);
});

for (const [name, state, verifyOnly] of [["ordinary", "error", false], ["--verify-only", "error", true], ["idle control", "idle", false]] as const)
  test(`archived Verify failures without a verdict settle for ${name} resume`, async t => {
    const { f, id } = await advanceRevision(t);
    const verify = await phaseRun(f, id);
    await (await verify.begin("Revise"))(done);
    await (await verify.begin("Review"))(scoped);
    await (await verify.begin("Apply"))(done);
    const first = await verify.open("Verify");
    verify.fail(first.call, "Network connection lost");
    const second = verify.spawn("Verify");
    verify.fail(second.call, "Network connection lost");
    stopRun(verify, "Network connection lost");
    const failed = [first.thread, second.thread];
    // The first worker ran a command that exited before it failed. The second ran none.
    const start = { threadId: first.thread, seq: 1, type: "item/started", scope: { kind: "turn", turnId: "spawn-turn" },
      data: { providerThreadId: first.thread + "-session", item: { id: "build", type: "commandExecution", status: "pending" } } };
    f.hooks.events = worker => worker === first.thread ? [start, { ...start, seq: 2, type: "item/completed",
      data: { ...start.data, item: { ...start.data.item, status: "completed", exitCode: 0 } } }] : [];
    f.hooks.thread = f.hooks.listed = worker => failed.includes(worker)
      ? { status: state, archivedAt: 2, runtime: { displayStatus: state } } : {};
    const count = f.dispatches.length;
    const receipt = await f.api.advance("parent", verify.history.run.id);
    assert.equal(receipt.recovery?.kind, "verify-only", JSON.stringify(receipt));
    assert.equal(receipt.settlement, undefined, JSON.stringify(receipt));
    const resumed = await f.api.resume("parent", id, verifyOnly);
    assert.equal(f.dispatches.length, count + 1);
    assert.equal(f.store.get(id).args.entry, "verify");
    assert.notEqual(resumed!.workflowId, verify.history.run.id);
    assert.equal(f.store.get(id).latest?.phase, "Apply");
    // The harness has no tell, queue, stop, archive or unarchive for workers, so any such call would have thrown.
    // Settlement keeps both failed calls and records no Verify evidence for them.
    for (const call of [first.call, second.call]) {
      assert.equal(call.status, "failed");
      assert.equal(call.error, "Network connection lost");
      assert.ok(call.result == null);
    }
    const saved = f.store.get(id);
    const ids = new Set([...verify.history.calls.map(call => call.id), verify.history.run.id, ...failed]);
    assert.equal(saved.latest?.phase, "Apply");
    const recorded = JSON.stringify([saved.verified, saved.decision]);
    for (const value of ids) assert.ok(!recorded.includes(value), "no accepted evidence for " + value);
  });

test("a terminal failure settles only while every piece of its evidence still matches", async t => {
  const variants: [string, RegExp | undefined][] = [
    ["matching evidence", undefined],
    ["decline for another request", /Unresolved automatic retry for failed request spawn/],
    ["decline changes before the recheck", /Provider-retry decision changed/],
    ["decline missing at the recheck", /Provider-retry decision changed/],
    ["live terminal session", /Unsettled terminal command/],
    ["queued retry", /queued work or retry/],
    ["two candidate failed turns", /not settled/],
    ["late restart continuation", /Unresolved host-daemon restart continuation/],
    ["stock call with a result", /not settled/],
    ["call attached to another worker", /not settled/],
    ["non-live call", /not settled/],
    ["provider error differs from the call", /not settled/],
  ];
  for (const [name, blocked] of variants) await t.test(name, async t => {
    const { f, id, run } = await acceptedRevision(t, true);
    completedRun(run);
    const call = run.history.calls[1];
    const child = call.childThreadId!;
    const worker = { status: "error", runtime: { displayStatus: "error" }, queuedMessageCount: name === "queued retry" ? 1 : 0 };
    f.hooks.thread = f.hooks.listed = id => id === child ? worker : {};
    let reads = 0;
    if (name === "decline for another request") f.hooks.retryDecision = () => ({ requestId: "older", decision: { kind: "decline" } });
    if (name === "decline changes before the recheck")
      f.hooks.retryDecision = () => ({ requestId: "spawn", decision: { kind: ++reads === 1 ? "decline" : "retry" } });
    if (name === "decline missing at the recheck")
      f.hooks.retryDecision = () => ++reads === 1 ? { requestId: "spawn", decision: { kind: "decline" } } : null;
    if (name === "live terminal session") f.hooks.terminals = id => id === child ? [{ id: "shell", status: "running" }] : [];
    if (name === "two candidate failed turns")
      f.hooks.events = id => id === child ? lifecycleEvents(id, "again", "failed") : [];
    if (name === "late restart continuation")
      f.hooks.events = id => id === child ? [{ threadId: id, seq: 1, id: "restart", type: "system/thread/interrupted",
        scope: { kind: "thread" }, data: { reason: "host-daemon-restarted" } }] : [];
    if (name === "stock call with a result") call.result = { stale: true };
    if (name === "call attached to another worker") call.childThreadId = "another-worker";
    if (name === "non-live call") call.source = "replay" as never;
    if (name === "provider error differs from the call") call.error = "A different stock error";
    const count = f.dispatches.length;
    if (name === "call attached to another worker" || name === "non-live call") {
      // Stock history that disagrees with the saved acceptance is rejected before any settlement.
      await assert.rejects(f.api.advance("parent", run.history.run.id), /conflicts with the completed stock run/);
      assert.equal(f.dispatches.length, count);
      return;
    }
    const receipt = await f.api.advance("parent", run.history.run.id);
    if (!blocked) {
      assert.equal(f.dispatches.length, count + 1, JSON.stringify(receipt));
    } else {
      assert.match(receipt.settlement ?? "", blocked, JSON.stringify(receipt));
      // The diagnostic names the run, the worker and the call.
      for (const [label, value] of [["run", run.history.run.id], ["worker", child], ["call", call.id]])
        assert.ok((receipt.settlement ?? "").includes(value), label + " missing from " + receipt.settlement);
      assert.equal(f.dispatches.length, count);
    }
  });
});

test("a detached process in the checkout holds the claim of a terminal-failure worker until it is gone", async t => {
  const { f, id, run } = await acceptedRevision(t, true);
  completedRun(run);
  const call = run.history.calls[1];
  const child = call.childThreadId!;
  f.hooks.thread = f.hooks.listed = worker => worker === child ? { status: "error", runtime: { displayStatus: "error" } } : {};
  f.hooks.detached = () => [{ pid: 4242, command: "nohup build", path: "/fixture" }];
  await assert.rejects(f.api.close("parent", id), /Detached process requires settlement on host: pid:4242 nohup build in \/fixture/);
  assert.equal(f.store.get(id).closed, undefined);
  assert.equal(call.status, "failed");
  assert.equal(call.error, "Accepted result response lost");
  f.hooks.detached = () => [];
  assert.equal((await f.api.close("parent", id)).disposition, "owner-closed");
});

test("a handoff saved before this change settles a proven terminal failure without a continuation acceptance", async t => {
  const { f, id, run } = await acceptedRevision(t, true);
  completedRun(run);
  const call = run.history.calls[1];
  const child = call.childThreadId!;
  f.hooks.thread = f.hooks.listed = worker => worker === child ? { status: "error", runtime: { displayStatus: "error" } } : {};
  const saved = structuredClone(f.store.get(id));
  const receipt = await f.api.advance("parent", run.history.run.id);
  assert.equal(receipt.settlement, undefined, JSON.stringify(receipt));
  assert.equal(f.dispatches.length, 2);
  const after = f.store.get(id);
  // Resume advances only the step and its dispatch. Nothing else in the record changes.
  const { args: savedArgs, ...savedRest } = saved as any;
  const { args: afterArgs, ...afterRest } = after as any;
  for (const key of ["latest", "applied", "reviewed", "decision", "verified"])
    assert.deepEqual(afterRest[key], savedRest[key], key);
  // Resume legitimately records the completed run. It synthesizes no acceptance for the failed call.
  assert.deepEqual(afterRest.continuation?.runs, [run.history.run.id]);
  assert.equal(afterArgs.coordinatorVersion, savedArgs.coordinatorVersion);
});

// Submission journal: store reopening and crash injection.
test("a database written before the submission journal reads back unchanged and is never rewritten", t => {
  const { db, store } = harness(t);
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const legacy = (id: string, owner: string, extra: object) => ({
    id, owner, projectId: "project", environmentId: "environment", hostId: "host",
    workspace: { ...workspace, checkout: "/" + id, changeDir: "/" + id + "/change" }, request,
    skills: {}, sourceHash: "old", reservedAt: now, predecessor: null, admitted: target.admitted,
    writerEvidence: { grants: [] },
    args: { handoff: id, attempt: "attempt-" + id, change: "feature", workspace, skills: {}, phaseModels: fixturePhaseModels, entry: "review" },
    ...extra,
  });
  const rows = [
    legacy("open-bound", "owner-a", { workflowId: "run-a", claims: undefined, decision: { id: "d", question: "q", evidence: "e", consequence: "c", kind: "routine" as const, planRevision: false } }),
    legacy("closed-inside", "owner-b", { workflowId: "run-b", closed: true, closedAt: now - 29 * day, ownerClosure: { phase: null, child: null, reason: "kept" } }),
    legacy("closed-outside", "owner-c", { workflowId: "run-c", closed: true, closedAt: now - 31 * day }),
    legacy("unbound", "owner-d", { submissionDiagnostic: "Stock submission acknowledgement unavailable: Error: lost" }),
  ].map(row => JSON.parse(JSON.stringify(row)));
  const preparation = { id: "prep", owner: "owner-e", projectId: "project", environmentId: "environment", hostId: "host",
    workspace, request, brief: "brief", reservedAt: now, planIdentity: null };
  for (const row of rows) db.prepare("INSERT INTO workflow_handoffs VALUES (?,?)").run(row.id, JSON.stringify(row));
  db.prepare("INSERT INTO workflow_preparations VALUES (?,?)").run("prep", JSON.stringify(preparation));
  const raw = () => db.prepare("SELECT id, body FROM workflow_handoffs ORDER BY id").all();
  const before = raw();
  const reopened = openHandoffs(db);
  assert.deepEqual(raw().map((row: any) => row.id), ["closed-inside", "open-bound", "unbound"]);
  for (const id of ["open-bound", "closed-inside", "unbound"]) {
    assert.deepEqual(reopened.get(id), rows.find(row => row.id === id));
    assert.equal(reopened.get(id).submission, undefined);
  }
  assert.deepEqual(reopened.preparation("prep"), preparation);
  assert.deepEqual(raw(), before.filter((row: any) => row.id !== "closed-outside"));
  assert.equal(store.open().length, 2);
});

test("a new reservation journals its predecessor and binds with the same journal", async t => {
  const f = closeFixture(t);
  f.stock.launch = async () => { throw Error("Lost resume acknowledgement"); };
  await f.api.resume(f.r.owner, f.r.id);
  const pending = f.store.get(f.r.id);
  assert.equal(pending.submission?.state, "dispatching");
  assert.equal(pending.submission?.reason, "resume");
  assert.equal(pending.submission?.predecessor?.workflowId, f.r.workflowId);
  assert.equal(pending.predecessor, f.r.workflowId);
});

for (const point of ["before dispatch", "after dispatch", "after launch", "after acknowledge"] as const) {
  test("a crash " + point + " during start never resends", async t => {
    const f = harness(t);
    const crash = f.injectCrash(point);
    const original = f.api.start(target.owner, request);
    original.catch(() => undefined);
    await crash.reached;
    crash.restore();
    const id = f.store.rows()[0].id;
    const saved = f.store.get(id);
    const expected = { "before dispatch": ["reserved", 0], "after dispatch": ["dispatching", 0],
      "after launch": ["dispatching", 1], "after acknowledge": ["acknowledged", 1] }[point];
    assert.deepEqual([saved.submission?.state, f.dispatches.length], expected);
    if (point === "after acknowledge") assert.equal(saved.submission?.runId, "stock-" + saved.args.attempt);
    // A replay, in a fresh process, inspects only.
    for (let i = 0; i < 2; i++) {
      const replay = await f.reload().start(target.owner, request);
      assert.equal(replay?.handoff, id);
      assert.equal(replay?.workflowId, undefined);
    }
    f.expireLease(id);
    assert.equal((await f.reload().start(target.owner, request))?.workflowId, undefined);
    assert.equal(f.dispatches.length, expected[1]);
    if (point === "before dispatch" || point === "after acknowledge") {
      const resumed = await f.reload().resume(target.owner, id);
      assert.equal(resumed?.workflowId, "stock-" + saved.args.attempt);
      assert.equal(f.store.get(id).submission?.state, "bound");
      assert.equal(f.dispatches.length, point === "before dispatch" ? 1 : 1);
    } else {
      // Dispatch may have begun, so the reservation stays held, is reported and is quarantined: resume refuses.
      const status = await f.reload().status(target.owner, id);
      assert.equal(status?.workflowId, undefined);
      assert.match(status?.submissionDiagnostic ?? "", /acknowledgement unavailable|no acknowledgement was saved/);
      assert.equal(status?.quarantine?.reason, "ambiguous-dispatch");
      // The summary uses the quarantine this very read computed from the expired lease.
      assert.deepEqual([status?.recoverySummary.state, status?.recoverySummary.cause], ["quarantined", "quarantine: ambiguous-dispatch"]);
      await assert.rejects(f.reload().resume(target.owner, id), /quarantined \(ambiguous-dispatch\)/);
      assert.equal(f.dispatches.length, expected[1]);
      assert.equal(f.store.get(id).submission?.state, "dispatching");
    }
  });
}

for (const point of ["before dispatch", "after dispatch", "after launch", "after acknowledge"] as const) {
  test("a crash " + point + " during resume keeps the predecessor and never resends", async t => {
    const f = closeFixture(t);
    const crash = f.injectCrash(point);
    const original = f.api.resume(f.r.owner, f.r.id);
    original.catch(() => undefined);
    await crash.reached;
    crash.restore();
    const saved = f.store.get(f.r.id);
    assert.equal(saved.submission?.predecessor?.workflowId, f.r.workflowId);
    assert.equal(saved.predecessor, f.r.workflowId);
    const launches = f.dispatches.length;
    // A live reserver or a held dispatch is only inspected, in both resume forms and in status.
    assert.equal((await f.reload().resume(f.r.owner, f.r.id))?.workflowId, undefined);
    await assert.rejects(f.reload().resume(f.r.owner, f.r.id, true), /open bound handoff/);
    assert.equal(f.dispatches.length, launches);
    f.expireLease(f.r.id);
    // A mismatched form never completes it.
    await assert.rejects(f.reload().resume(f.r.owner, f.r.id, true), /open bound handoff/);
    assert.equal(f.dispatches.length, launches);
    const done = await f.reload().resume(f.r.owner, f.r.id);
    if (point === "before dispatch" || point === "after acknowledge") {
      assert.equal(done?.workflowId, "stock-" + saved.args.attempt);
      assert.equal(f.store.get(f.r.id).submission?.predecessor, undefined);
      assert.equal(f.dispatches.length, 1);
    } else {
      assert.equal(done?.workflowId, undefined);
      assert.equal(f.store.get(f.r.id).submission?.predecessor?.workflowId, f.r.workflowId);
      assert.equal(f.dispatches.length, launches);
    }
  });
}

test("a stalled reserver and a recovering resume race: exactly one launch", async t => {
  const f = closeFixture(t);
  const crash = f.injectCrash("before dispatch");
  f.api.resume(f.r.owner, f.r.id).catch(() => undefined);
  await crash.reached;
  crash.restore();
  const reserved = f.store.get(f.r.id);
  f.expireLease(f.r.id);
  assert.equal((await f.reload().resume(f.r.owner, f.r.id))?.workflowId, "stock-" + reserved.args.attempt);
  assert.equal(f.store.dispatch(reserved), undefined);
  assert.equal(f.dispatches.length, 1);
  // A live lease refuses a recovering dispatch.
  const live = closeFixture(t);
  const second = live.injectCrash("before dispatch");
  live.api.resume(live.r.owner, live.r.id).catch(() => undefined);
  await second.reached;
  second.restore();
  assert.equal(live.store.dispatch(live.store.get(live.r.id), true), undefined);
  assert.equal(live.store.dispatch(live.store.get(live.r.id))?.submission?.state, "dispatching");
});

test("a failed revalidation leaves an expired reservation held and a start replay or advance never completes it", async t => {
  const f = closeFixture(t);
  const crash = f.injectCrash("before dispatch");
  f.api.resume(f.r.owner, f.r.id).catch(() => undefined);
  await crash.reached;
  crash.restore();
  f.expireLease(f.r.id);
  const reserved = f.store.get(f.r.id);
  f.hooks.identity = () => "changed";
  await assert.rejects(f.reload().resume(f.r.owner, f.r.id), /Cannot complete the reserved submission/);
  assert.deepEqual(f.store.get(f.r.id), reserved);
  delete f.hooks.identity;
  assert.equal((await f.reload().start(f.r.owner, request))?.workflowId, undefined);
  assert.equal(f.dispatches.length, 0);
  assert.deepEqual(f.store.get(f.r.id), reserved);
});

test("a verify-only reservation is completed only by a verify-only resume", async t => {
  const f = closeFixture(t);
  const crash = f.injectCrash("before dispatch");
  f.api.resume(f.r.owner, f.r.id).catch(() => undefined);
  await crash.reached;
  crash.restore();
  f.store.update(f.store.get(f.r.id), r => { r.submission!.reason = "verify-only"; });
  f.expireLease(f.r.id);
  // Ordinary resume must not complete a verify-only reservation.
  assert.equal((await f.reload().resume(f.r.owner, f.r.id))?.workflowId, undefined);
  assert.equal(f.dispatches.length, 0);
  const done = await f.reload().resume(f.r.owner, f.r.id, true);
  assert.equal(done?.workflowId, "stock-" + f.store.get(f.r.id).args.attempt);
  assert.equal(f.dispatches.length, 1);
});

test("an acknowledged run binds only under the original identity checks", async t => {
  const f = closeFixture(t);
  const crash = f.injectCrash("after acknowledge");
  f.api.resume(f.r.owner, f.r.id).catch(() => undefined);
  await crash.reached;
  crash.restore();
  const acknowledged = f.store.get(f.r.id);
  // The live reserver is still verifying, so another resume only inspects.
  assert.equal((await f.reload().resume(f.r.owner, f.r.id))?.workflowId, undefined);
  f.expireLease(f.r.id);
  const history = f.stock.history;
  // An acknowledgement from an older attempt confers nothing.
  f.store.update(f.store.get(f.r.id), r => { r.submission!.attempt = "older"; });
  assert.equal((await f.reload().resume(f.r.owner, f.r.id))?.workflowId, undefined);
  f.store.update(f.store.get(f.r.id), r => { r.submission!.attempt = acknowledged.args.attempt; });
  // History that disagrees confers nothing and quarantines the handoff as a conflicting identity.
  f.stock.history = async (...args) => {
    const h = await history(...args);
    return { ...h, run: { ...h.run, environmentId: "moved" } };
  };
  assert.equal((await f.reload().resume(f.r.owner, f.r.id))?.workflowId, undefined);
  assert.match(f.store.get(f.r.id).submissionDiagnostic ?? "", /observed moved/);
  const quarantined = f.store.get(f.r.id).quarantine;
  assert.equal(quarantined?.reason, "conflicting-identity");
  assert.match(quarantined?.missing.join(" ") ?? "", /observed environment moved.*expected environment environment/);
  f.stock.history = history;
  // Agreeing history does not bind through resume either. Only an exact completion notice does, as restored proof.
  await assert.rejects(f.reload().resume(f.r.owner, f.r.id), /quarantined \(conflicting-identity\)/);
  assert.equal(f.store.get(f.r.id).workflowId, undefined);
  Object.assign((await history("stock-" + acknowledged.args.attempt)).run, { status: "succeeded" });
  const restored = await f.reload().advance(f.r.owner, "stock-" + acknowledged.args.attempt);
  assert.equal(restored.workflowId, "stock-" + acknowledged.args.attempt);
  assert.ok(f.store.get(f.r.id).quarantine?.restored);
  assert.equal(f.dispatches.length, 1);
});

test("an exact completion notice binds a dispatching reservation without resubmitting", async t => {
  const f = harness(t);
  const crash = f.injectCrash("after launch");
  f.api.start(target.owner, request).catch(() => undefined);
  await crash.reached;
  crash.restore();
  const id = f.store.rows()[0].id;
  const held = f.store.get(id);
  assert.equal(held.submission?.state, "dispatching");
  const run = await f.stock.history("stock-" + held.args.attempt);
  run.run.status = "succeeded";
  await f.reload().advance(target.owner, run.run.id);
  const bound = f.store.get(id);
  assert.equal(bound.workflowId, run.run.id);
  assert.equal(bound.submission?.state, "bound");
  assert.equal(f.dispatches.length, 1);
});

async function crashedAdvance(t: TestContext, point: "before dispatch" | "after dispatch" | "after launch" | "after acknowledge") {
  const fixture = await acceptedRevision(t);
  completedRun(fixture.run);
  const initial = fixture.run.history.run.id;
  const crash = fixture.f.injectCrash(point);
  fixture.f.api.advance("parent", initial).catch(() => undefined);
  await crash.reached;
  crash.restore();
  return { ...fixture, initial, launches: fixture.f.dispatches.length };
}

for (const point of ["before dispatch", "after dispatch", "after launch", "after acknowledge"] as const) {
  test("a crash " + point + " during advance never resends and only the owner's resume completes it", async t => {
    const { f, id, initial, launches } = await crashedAdvance(t, point);
    const held = f.store.get(id);
    assert.equal(held.submission?.reason, "advance");
    // A live lease, an exact alias replay and a second advance only inspect.
    await f.reload().advance("parent", initial);
    assert.equal(f.dispatches.length, launches);
    f.expireLease(id);
    // An expired reservation is not completed by advance.
    await f.reload().advance("parent", initial);
    assert.equal(f.dispatches.length, launches);
    assert.equal(f.store.get(id).workflowId, held.workflowId);
    if (point === "before dispatch" || point === "after acknowledge") {
      const done = await f.reload().resume("parent", id);
      assert.equal(done?.workflowId, "stock-" + held.args.attempt);
      assert.equal(f.store.get(id).submission?.state, "bound");
    } else {
      await assert.rejects(f.reload().resume("parent", id), /quarantined \(ambiguous-dispatch\)/);
      assert.equal(f.store.get(id).submission?.state, "dispatching");
    }
  });
}

test("an expired advance reservation stays held when the inputs changed after the accepted phase", async t => {
  const { f, id, launches } = await crashedAdvance(t, "before dispatch");
  f.expireLease(id);
  const reserved = f.store.get(id);
  f.snapshots.value = { ...f.snapshots.value, full: "edited" };
  await assert.rejects(f.reload().resume("parent", id), /Cannot complete the reserved submission.*inputs changed/);
  assert.deepEqual(f.store.get(id), reserved);
  assert.equal(f.dispatches.length, launches);
});

test("an expired verify-only reservation stays held when the checkout left its checkpoint", async t => {
  const f = failedVerifyFixture(t);
  const crash = f.injectCrash("before dispatch");
  f.api.resume(f.r.owner, f.r.id, true).catch(() => undefined);
  await crash.reached;
  crash.restore();
  assert.equal(f.store.get(f.r.id).submission?.reason, "verify-only");
  assert.ok(f.store.get(f.r.id).args.verifyCheckpoint);
  f.expireLease(f.r.id);
  const reserved = f.store.get(f.r.id);
  const launches = f.dispatches.length;
  f.snapshots.value = { ...f.snapshots.value, full: "edited" };
  await assert.rejects(f.reload().resume(f.r.owner, f.r.id, true), /Cannot complete the reserved submission.*Checkout differs/);
  assert.deepEqual(f.store.get(f.r.id), reserved);
  assert.equal(f.dispatches.length, launches);
});

// A never-dispatched reservation completes only after the shared settlement proof for its predecessor.
const unsettled = (id: string) => id === "child" ? [{ id: "queued-retry" }] : [];
async function assertSettledBeforeLaunch(f: Pick<ReturnType<typeof closeFixture>, "expireLease" | "store" | "dispatches" | "hooks" | "reload">, id: string, owner: string, verifyOnly?: boolean, queue = unsettled) {
  f.expireLease(id);
  const reserved = f.store.get(id);
  const launches = f.dispatches.length;
  f.hooks.queue = queue;
  await assert.rejects(f.reload().resume(owner, id, verifyOnly),
    /Cannot complete the reserved submission.*while checking worker .*queued work or retry/);
  assert.equal(f.dispatches.length, launches);
  assert.deepEqual(f.store.get(id), reserved);
  delete f.hooks.queue;
  const done = await f.reload().resume(owner, id, verifyOnly);
  assert.equal(done?.workflowId, "stock-" + reserved.args.attempt);
  assert.equal(f.dispatches.length, launches + 1);
  await f.reload().resume(owner, id, verifyOnly).catch(() => undefined);
  assert.equal(f.dispatches.length, launches + 1);
}

test("an expired resume reservation waits for unsettled predecessor work before launching", async t => {
  const f = closeFixture(t);
  const crash = f.injectCrash("before dispatch");
  f.api.resume(f.r.owner, f.r.id).catch(() => undefined);
  await crash.reached;
  crash.restore();
  await assertSettledBeforeLaunch(f, f.r.id, f.r.owner);
});

test("an expired verify-only reservation waits for unsettled predecessor work before launching", async t => {
  const f = failedVerifyFixture(t);
  const crash = f.injectCrash("before dispatch");
  f.api.resume(f.r.owner, f.r.id, true).catch(() => undefined);
  await crash.reached;
  crash.restore();
  await assertSettledBeforeLaunch(f, f.r.id, f.r.owner, true);
});

test("an expired advance reservation waits for unsettled predecessor work before launching", async t => {
  const { f, id } = await crashedAdvance(t, "before dispatch");
  await assertSettledBeforeLaunch(f, id, "parent", undefined, () => [{ id: "queued-retry" }]);
});

test("an untrusted run ID hint confers nothing on a reserved handoff", async t => {
  const f = harness(t);
  const crash = f.injectCrash("before dispatch");
  f.api.start(target.owner, request).catch(() => undefined);
  await crash.reached;
  crash.restore();
  const id = f.store.rows()[0].id;
  const held = f.store.get(id);
  await f.reload().advance(target.owner, "stock-" + held.args.attempt).catch(() => undefined);
  f.expireLease(id);
  await f.reload().advance(target.owner, "stock-guessed").catch(() => undefined);
  assert.equal(f.store.get(id).workflowId, undefined);
  assert.equal(f.store.get(id).submission?.state, "reserved");
  assert.equal(f.dispatches.length, 0);
});

test("a crash after bind is an exact replay: the bound handoff is returned and nothing is resent", async t => {
  const f = harness(t);
  const first = (await f.api.start(target.owner, request))!;
  assert.equal(f.store.get(first.handoff).submission?.state, "bound");
  const replay = await f.reload().start(target.owner, request);
  assert.equal(replay?.handoff, first.handoff);
  assert.equal(replay?.workflowId, first.workflowId);
  assert.equal(f.dispatches.length, 1);
});

test("overlapping completion replay, advance and manual resume reserve and dispatch one successor", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const initial = run.history.run.id;
  const before = f.dispatches.length;
  const results = await Promise.allSettled([
    f.api.advance("parent", initial), f.reload().advance("parent", initial), f.reload().resume("parent", id),
  ]);
  // A resume that arrives once the successor runs is refused as an ordinary resume of a running run.
  for (const [index, result] of results.entries())
    if (result.status === "rejected") assert.ok(index === 2 && /is running/.test(String(result.reason)), String(result.reason));
  assert.equal(f.dispatches.length, before + 1);
  const winner = f.store.get(id);
  assert.equal(winner.predecessor, initial);
  assert.equal(f.store.rows().length, 1);
  // Later triggers see the existing successor and change nothing.
  const saved = f.store.get(id);
  await f.reload().advance("parent", initial);
  await f.reload().resume("parent", id).catch(error => assert.match(String(error), /is running/));
  assert.deepEqual(f.store.get(id), saved);
  assert.equal(f.dispatches.length, before + 1);
});

test("a resume that wins the transition leaves a delayed advance of the completed run with the successor", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const initial = run.history.run.id;
  const lost = f.stock.launch;
  const entered = gate(), pause = gate();
  f.stock.launch = async (...args) => { entered.open(); await pause.wait; return lost(...args); };
  const resumed = f.api.resume("parent", id);
  await entered.wait;
  // The successor is reserved and dispatching. The completed run's notice finds it and changes nothing.
  const held = f.store.get(id);
  assert.equal(held.predecessor, initial);
  const delayed = await f.reload().advance("parent", initial);
  assert.equal(delayed.attempt, held.args.attempt);
  assert.deepEqual(f.store.get(id), held);
  pause.open();
  await resumed;
  assert.equal(f.dispatches.length, 2);
});

test("a trigger carrying an older run ID than the current binding changes nothing", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const initial = run.history.run.id;
  await f.api.advance("parent", initial);
  const saved = f.store.get(id);
  const launches = f.dispatches.length;
  assert.equal(saved.workflowId, "stock-" + saved.args.attempt);
  // A manual resume after the advance consumed the notice, then a delayed notice for the first run.
  const delayed = await f.reload().advance("parent", initial);
  assert.equal(delayed.workflowId, saved.workflowId);
  assert.deepEqual(f.store.get(id), saved);
  assert.equal(f.dispatches.length, launches);
});

test("a notice for a run earlier in the resume chain than the current binding changes nothing", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const initial = run.history.run;
  await f.api.advance("parent", initial.id);
  // The completed run itself resumed an earlier run, whose notice now arrives late.
  const earlier = { ...initial, id: "stock-earlier", resumedFromRunId: null };
  initial.resumedFromRunId = earlier.id;
  const read = f.stock.history;
  f.stock.history = async (runId, ...rest) => runId === earlier.id ? { run: earlier, calls: [] } : read(runId, ...rest);
  const saved = f.store.get(id);
  const launches = f.dispatches.length;
  const delayed = await f.reload().advance("parent", earlier.id);
  assert.equal(delayed.attempt, saved.args.attempt);
  assert.deepEqual(f.store.get(id), saved);
  assert.equal(f.dispatches.length, launches);
});

// A resume whose launch reached stock but whose reply was lost: the run exists, Loop never saw its ID.
async function lostResume(t: TestContext) {
  const f = closeFixture(t);
  const launch = f.stock.launch;
  f.stock.launch = async (...args) => { await launch(...args); throw Error("Lost resume acknowledgement"); };
  const status = await f.api.resume(f.r.owner, f.r.id);
  const held = f.store.get(f.r.id);
  return { f, held, status, runId: "stock-" + held.args.attempt };
}

test("a resume with a lost acknowledgement reports its missing evidence and refuses every other path", async t => {
  const { f, held, status } = await lostResume(t);
  assert.equal(held.submission?.state, "dispatching");
  assert.equal(status?.submissionHold?.predecessor, f.r.workflowId);
  assert.match(status?.submissionHold?.missing.join(" ") ?? "", /acknowledged run ID.*terminal completion notice/);
  assert.match(status?.submissionHold?.recheck.command ?? "", /status/);
  await assert.rejects(f.api.close(f.r.owner, f.r.id, held.args.attempt), /initial unbound/);
  const launches = f.dispatches.length;
  for (let i = 0; i < 2; i++) assert.equal((await f.reload().resume(f.r.owner, f.r.id))?.attempt, held.args.attempt);
  f.expireLease(f.r.id);
  assert.equal((await f.reload().resume(f.r.owner, f.r.id))?.workflowId, undefined);
  assert.equal(f.dispatches.length, launches);
  const { quarantine, ...rest } = f.store.get(f.r.id);
  assert.deepEqual(rest, { ...held, submission: { ...held.submission!, leaseUntil: 0 } });
  assert.equal(quarantine?.reason, "ambiguous-dispatch");
});

test("a delayed exact completion reconciles a held resume once and a repeat replays the result", async t => {
  const { f, held, runId } = await lostResume(t);
  const history = await f.stock.history(runId);
  Object.assign(history.run, { status: "succeeded" });
  const launches = f.dispatches.length;
  const first = await f.reload().advance(f.r.owner, runId);
  assert.equal(first.workflowId, runId);
  const bound = f.store.get(f.r.id);
  assert.equal(bound.submission?.state, "bound");
  assert.equal(bound.submission?.predecessor, undefined);
  assert.equal(bound.args.attempt, held.args.attempt);
  const second = await f.reload().advance(f.r.owner, runId);
  assert.equal(second.workflowId, runId);
  assert.deepEqual(f.store.get(f.r.id), bound);
  assert.equal(f.dispatches.length, launches);
});

test("an owner stop recorded before the late notice wins and the binding is kept for inspection", async t => {
  const { f, runId } = await lostResume(t);
  await f.api.stop(f.r.owner, f.r.id);
  assert.equal(f.store.get(f.r.id).ownerStopped, true);
  Object.assign((await f.stock.history(runId)).run, { status: "succeeded" });
  const launches = f.dispatches.length;
  const late = await f.reload().advance(f.r.owner, runId);
  assert.equal(late.workflowId, runId);
  const saved = f.store.get(f.r.id);
  assert.equal(saved.ownerStopped, true);
  assert.equal(f.dispatches.length, launches);
});

test("a run ID hint or a moved parent never reconciles a held resume", async t => {
  const { f, held, runId } = await lostResume(t);
  const history = await f.stock.history(runId);
  Object.assign(history.run, { status: "succeeded" });
  await assert.rejects(f.reload().advance(f.r.owner, "stock-guessed"), /./);
  assert.equal(f.store.get(f.r.id).workflowId, undefined);
  history.run.environmentId = "moved";
  await assert.rejects(f.reload().advance(f.r.owner, runId), /Expected environment environment, observed moved/);
  history.run.environmentId = "environment";
  history.run.originThreadId = "another-parent";
  await assert.rejects(f.reload().advance(f.r.owner, runId), /does not match/);
  assert.deepEqual(f.store.get(f.r.id), held);
});

test("a definitive rejection before creation restores the predecessor and a lost start acknowledgement stays held", async t => {
  const f = closeFixture(t);
  const before = f.store.get(f.r.id);
  f.stock.launch = async (_script, _args, predecessor) => ({
    rejectedResume: "bb workflows failed: Cannot resume workflow run " + predecessor + " from a different environment or folder" });
  const rejected = await f.api.resume(f.r.owner, f.r.id);
  assert.equal(rejected?.workflowId, before.workflowId);
  const restored = f.store.get(f.r.id);
  assert.equal(restored.workflowId, before.workflowId);
  assert.equal(restored.args.attempt, before.args.attempt);
  assert.match(restored.rejectedResume?.diagnostic ?? "", /different environment/);
  assert.equal(rejected?.submissionHold, undefined);

  const start = harness(t);
  const launch = start.stock.launch;
  start.stock.launch = async (...args) => { await launch(...args); throw Error("Lost start acknowledgement"); };
  const pending = await start.api.start(target.owner, request);
  assert.equal(pending?.workflowId, undefined);
  assert.equal(pending?.submissionHold?.predecessor, undefined);
  // An initial submission without execution evidence stays abandonable.
  const abandoned = await start.api.close(target.owner, pending!.handoff, pending!.attempt);
  assert.equal(abandoned?.disposition, "owner-closed");
});

// Quarantine of a delivery whose outcome Loop cannot resolve.
test("owner status surfaces a quarantine write failure and keeps the ambiguous dispatch held", async t => {
  const { f } = await lostResume(t);
  f.expireLease(f.r.id);
  const saved = f.store.get(f.r.id);
  const launches = f.dispatches.length;
  f.db.exec(`CREATE TRIGGER fail_quarantine BEFORE UPDATE ON workflow_handoffs
    WHEN json_extract(NEW.body, '$.quarantine.reason') = 'ambiguous-dispatch'
    BEGIN SELECT RAISE(ABORT, 'fixture quarantine write failure'); END`);

  await assert.rejects(f.reload().status(f.r.owner, f.r.id), /fixture quarantine write failure/);
  assert.deepEqual(f.store.get(f.r.id), saved);
  await assert.rejects(startOther(f.reload()), /Checkout \/fixture is claimed by/);
  assert.equal(f.dispatches.length, launches);

  f.db.exec("DROP TRIGGER fail_quarantine");
  const status = await f.reload().status(f.r.owner, f.r.id);
  assert.equal(status?.quarantine?.reason, "ambiguous-dispatch");
  assert.deepEqual(f.store.get(f.r.id).quarantine, status?.quarantine);
  assert.equal(status?.checkoutReleased, false);
  assert.equal(f.dispatches.length, launches);
});

for (const route of ["status", "advance", "reconcile"] as const) {
  test("an expired dispatch rechecked by " + route + " is quarantined exactly once and survives a reload", async t => {
    const { f } = await lostResume(t);
    const recheck = (api: typeof f.api) => route === "status" ? api.status(f.r.owner, f.r.id)
      : route === "advance" ? api.advance(f.r.owner, "stock-guessed").catch(() => undefined) : api.reconcile();
    await recheck(f.reload());
    assert.equal(f.store.get(f.r.id).quarantine, undefined, "a live lease is not uncertain yet");
    f.expireLease(f.r.id);
    await recheck(f.reload());
    const first = f.store.get(f.r.id).quarantine!;
    assert.equal(first.reason, "ambiguous-dispatch");
    assert.deepEqual(first.missing, ["acknowledged run ID", "exact terminal completion notice"]);
    assert.match(first.recheck.command, /status/);
    assert.match(first.recheck.instruction, /resume/);
    await recheck(f.reload());
    await f.reload().status(f.r.owner, f.r.id);
    assert.deepEqual(f.store.get(f.r.id).quarantine, first);
    assert.equal((await f.reload().status(f.r.owner, f.r.id))?.quarantine?.reason, "ambiguous-dispatch");
  });
}

test("an acknowledgement whose run is in another environment is quarantined as a conflicting identity", async t => {
  const f = closeFixture(t);
  const read = f.stock.history, predecessor = f.r.workflowId;
  f.stock.history = async (id, complete) => {
    const h = await read(id, complete);
    return id === predecessor ? h : { ...h, run: { ...h.run, environmentId: "moved" } };
  };
  const status = await f.api.resume(f.r.owner, f.r.id);
  assert.equal(status?.workflowId, undefined);
  const q = f.store.get(f.r.id).quarantine!;
  assert.equal(q.reason, "conflicting-identity");
  assert.deepEqual(q.missing.map(m => m.replace(/ of run \S+/, "")), ["observed environment moved", "expected environment environment"]);
  assert.deepEqual((await f.reload().status(f.r.owner, f.r.id))?.quarantine, q);
  assert.equal(f.store.get(f.r.id).submission?.state, "acknowledged");
});

test("a quarantined handoff gets no clearance, and status reports it with every claim kept", async t => {
  const f = closeFixture(t, "Apply");
  f.store.quarantine(f.r.id, v => { v.quarantine = quarantineRecord; });
  const saved = f.store.get(f.r.id);
  await assert.rejects(f.api.phase("child", { handoff: f.r.id, attempt: saved.args.attempt, phase: "Apply", action: "begin" }),
    /Clearance refused.*quarantined \(ambiguous-dispatch\)/);
  assert.deepEqual(f.store.get(f.r.id), saved);
  const status = await f.api.status(f.r.owner, f.r.id);
  assert.deepEqual([status?.disposition, status?.checkoutReleased], ["pending", false]);
  assert.equal(status?.quarantine?.reason, "ambiguous-dispatch");
  await assert.rejects(startOther(f.api), /Checkout \/fixture is claimed by/);
  assert.throws(() => f.store.dispatch({ ...saved, submission: { ...saved.submission!, state: "reserved" } }), /quarantined/);
});

test("advance, a due recovery and the background pass launch nothing for a quarantined handoff", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  await f.api.status("parent", id);
  f.store.quarantine(id, v => { v.quarantine = quarantineRecord; });
  const saved = f.store.get(id);
  t.mock.timers.setTime(failedAt + 60_000);
  await f.api.reconcile();
  const advanced = await f.api.advance("parent", runId);
  assert.equal(advanced.quarantine?.reason, "ambiguous-dispatch");
  assert.equal(f.dispatches.length, 1);
  assert.deepEqual(f.store.get(id).quarantine, saved.quarantine);
  assert.equal(f.store.get(id).recoveryBudget, undefined);
  assert.equal(f.store.get(id).args.attempt, saved.args.attempt);
  const accepted = await acceptedRevision(t);
  completedRun(accepted.run);
  accepted.f.store.quarantine(accepted.id, v => { v.quarantine = quarantineRecord; });
  const launches = accepted.f.dispatches.length;
  await accepted.f.api.reconcile();
  await accepted.f.api.advance("parent", accepted.run.history.run.id);
  assert.equal(accepted.f.dispatches.length, launches);
  assert.equal(accepted.f.store.get(accepted.id).continuation?.runs.length ?? 0, 0);
});

test("a later exact completion notice restores proof without reactivating, and a failed resume keeps it", async t => {
  const { f, held, runId } = await lostResume(t);
  f.expireLease(f.r.id);
  await f.api.status(f.r.owner, f.r.id);
  await assert.rejects(f.reload().resume(f.r.owner, f.r.id), /quarantined \(ambiguous-dispatch\)/);
  assert.ok(f.store.get(f.r.id).quarantine);
  Object.assign((await f.stock.history(runId)).run, { status: "succeeded" });
  const launches = f.dispatches.length;
  const restored = await f.reload().advance(f.r.owner, runId);
  assert.equal(restored.workflowId, runId);
  const row = f.store.get(f.r.id);
  assert.equal(row.workflowId, runId);
  assert.equal(row.quarantine?.restored?.evidence, "exact completion notice for run " + runId);
  assert.equal(row.continuation?.runs.length ?? 0, 0);
  assert.equal(f.dispatches.length, launches);
  await f.reload().advance(f.r.owner, runId);
  assert.deepEqual(f.store.get(f.r.id).quarantine, row.quarantine);
  assert.equal(f.dispatches.length, launches);
  await assert.rejects(f.api.phase("child", { handoff: f.r.id, attempt: held.args.attempt, phase: "Apply", action: "begin" }),
    /Clearance refused.*quarantined/);
  // A resume that fails its guards leaves the quarantine in place. Only a committed eligible resume removes it.
  await f.reload().resume(f.r.owner, f.r.id).catch(() => undefined);
  assert.deepEqual(f.store.get(f.r.id).quarantine, row.quarantine);
});

// Review is clean, a first Apply worker fails and stock dispatches a replacement that is never cleared.
async function uncleared(t: TestContext) {
  const fixture = await startedRun(t);
  await (await fixture.run.begin("Review"))(clean);
  const first = await fixture.run.open("Apply");
  fixture.run.fail(first.call, "worker crashed");
  const replacement = fixture.run.spawn("Apply");
  return { ...fixture, first, replacement };
}

test("a replacement that fails before clearance is reported once with its failure, across reads and a reload", async t => {
  const { f, id, run, first, replacement } = await uncleared(t);
  run.fail(replacement.call, "replacement crashed");
  stopRun(run, "replacement crashed");
  const read = async () => (await f.reload().status("parent", id))!;
  const status = await read();
  const entries = status.dispatches.filter(entry => entry.call === replacement.call.id);
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0], { kind: "stock-replacement", run: run.history.run.id, call: replacement.call.id,
    worker: replacement.thread, missing: ["request"], failure: "replacement crashed", cleared: false, completed: true });
  // The first call was a clearance, not a retry dispatch.
  assert.equal(status.dispatches.some(entry => entry.call === first.call.id), false);
  const steps = status.automaticSteps.filter(step => step.call === replacement.call.id);
  assert.equal(steps.length, 1);
  assert.deepEqual({ ...steps[0], at: undefined, reason: undefined }, { kind: "failed-call-retry", run: run.history.run.id,
    call: replacement.call.id, worker: replacement.thread, at: undefined, reason: undefined });
  assert.match(steps[0].reason, /worker crashed/);
  // Duplicate reads and a store reopen leave identical entries and write nothing.
  const saved = f.store.get(id);
  assert.deepEqual((await read()).dispatches, status.dispatches);
  await f.api.status("parent", id);
  assert.deepEqual(f.store.get(id), saved);
});

test("a provider retry in the same worker is distinct from a stock replacement under the same call", async t => {
  const { f, id, run, replacement } = await uncleared(t);
  replacement.call.providerRetryAttempts = 1;
  Object.assign(replacement.call, { status: "failed", error: "provider overloaded" });
  const status = (await f.api.status("parent", id))!;
  const kinds = status.dispatches.filter(entry => entry.call === replacement.call.id).map(entry => entry.kind).sort();
  assert.deepEqual(kinds, ["provider-retry", "stock-replacement"]);
  // Only the replacement is a logical retry, so a provider retry adds no automatic step.
  assert.equal(status.automaticSteps.filter(step => step.call === replacement.call.id).length, 1);
  assert.equal(run.history.calls.length, 3);
  assert.deepEqual((await f.reload().status("parent", id))!.dispatches, status.dispatches);
});

test("a provider retry records its request from the worker's retry lineage", async t => {
  const { f, id, replacement } = await uncleared(t);
  replacement.call.providerRetryAttempts = 1;
  const retry = lifecycleEvents(replacement.thread, "retry", "completed", 4);
  Object.assign(retry[0].data, { retryOfRequestId: "spawn", retryAttempt: 2 });
  f.hooks.lifecycle = worker => worker === replacement.thread ? [...lifecycleEvents(worker, "spawn", "failed"), ...retry] : undefined;
  const entry = (await f.api.status("parent", id))!.dispatches.find(item => item.kind === "provider-retry");
  assert.equal(entry?.request, "retry");
  assert.equal(entry?.missing, undefined);
});

test("an observed replacement without positive proof stays uncleared", async t => {
  const { f, id, replacement } = await uncleared(t);
  const initial = (await f.api.status("parent", id))!;
  assert.equal(initial.automaticSteps.length, 1);
  assert.equal(initial.dispatches[0].cleared, false);
  await assert.rejects(replacement.phase({ action: "begin", roots: [workspace.checkout] }), /no machine proof/);
  const current = (await f.reload().status("parent", id))!;
  assert.equal(current.automaticSteps.length, 1);
  assert.deepEqual([current.dispatches.length, current.dispatches[0].cleared, current.dispatches[0].completed], [1, false, false]);
});

test("a replacement with no observed worker is recorded with its missing identifier and never merged", async t => {
  const { f, id, run, replacement } = await uncleared(t);
  replacement.call.childThreadId = null;
  run.fail(replacement.call, "replacement crashed");
  const status = (await f.api.status("parent", id))!;
  const [entry] = status.dispatches;
  assert.equal(entry.worker, undefined);
  assert.deepEqual(entry.missing, ["worker", "request"]);
  const [step] = status.automaticSteps;
  assert.equal(step.worker, undefined);
  assert.equal("worker" in step, false);
  assert.deepEqual(step.missing, ["worker"]);
  assert.equal(step.call, replacement.call.id);
});

test("a worker observed after the dispatch was recorded fills the same entry and step", async t => {
  const { f, id, replacement } = await uncleared(t);
  const thread = replacement.call.childThreadId;
  replacement.call.childThreadId = null;
  const early = (await f.api.status("parent", id))!;
  assert.deepEqual(early.dispatches[0].missing, ["worker", "request"]);
  replacement.call.childThreadId = thread;
  const read = async () => (await f.reload().status("parent", id))!;
  for (const status of [await f.api.status("parent", id), await read(), await read()]) {
    assert.equal(status!.dispatches.length, 1);
    assert.equal(status!.dispatches[0].worker, thread);
    assert.deepEqual(status!.dispatches[0].missing, ["request"]);
    assert.equal(status!.automaticSteps.length, 1);
    assert.equal(status!.automaticSteps[0].worker, thread);
    assert.equal("missing" in status!.automaticSteps[0], false);
  }
});

test("a provider retry recorded before its lineage was readable is upgraded, not duplicated", async t => {
  const { f, id, replacement } = await uncleared(t);
  replacement.call.providerRetryAttempts = 1;
  const providers = async () => (await f.reload().status("parent", id))!.dispatches.filter(entry => entry.kind === "provider-retry");
  assert.deepEqual((await providers()).map(entry => entry.request), [undefined]);
  const retry = lifecycleEvents(replacement.thread, "retry", "completed", 4);
  Object.assign(retry[0].data, { retryOfRequestId: "spawn", retryAttempt: 2 });
  f.hooks.lifecycle = worker => worker === replacement.thread ? [...lifecycleEvents(worker, "spawn", "failed"), ...retry] : undefined;
  for (let i = 0; i < 2; i++) {
    const entries = await providers();
    assert.deepEqual(entries.map(entry => entry.request), ["retry"]);
    assert.equal(entries[0].missing, undefined);
  }
});

test("a plan revision recorded on owner resume omits the call and worker it never had", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  const apply = await run.begin("Apply");
  await apply(done);
  run.cancel();
  f.snapshots.value = { ...domainEvidence, meaning: "edited between attempts", full: "edited" };
  await f.api.resume("parent", id);
  const [step] = f.store.get(id).automatic!;
  assert.equal(step.kind, "plan-revision");
  assert.deepEqual([step.call, step.worker], [undefined, undefined]);
  assert.equal("call" in step || "worker" in step, false);
  assert.deepEqual(step.missing, ["call", "worker"]);
  assert.equal(step.run, run.history.run.id);
  assert.doesNotMatch(JSON.stringify(step), /"resume"|"loop"/);
});

test("the status reference documents every dispatch, automatic step and held submission field", async t => {
  const doc = readFileSync("docs/reference/status.md", "utf8");
  const documented = (label: string, keys: string[]) => {
    for (const key of keys) assert.ok(doc.includes("`" + key + "`"), "docs/reference/status.md is missing " + label + " field " + key);
  };
  const { f, id, run, replacement } = await uncleared(t);
  replacement.call.childThreadId = null;
  run.fail(replacement.call, "replacement crashed");
  const status = (await f.api.status("parent", id))!;
  documented("dispatches", [...new Set(status.dispatches.flatMap(Object.keys))]);
  documented("automaticSteps", [...new Set(status.automaticSteps.flatMap(Object.keys))]);
  // The documented shapes list the same names the fixture output carries.
  for (const shape of [/`\{ kind, run, call, worker, request, missing, failure, cleared, completed \}`/,
    /`\{ kind, reason, run, call, worker, request, missing, at \}`/]) assert.match(doc, shape);
  const held = await lostResume(t);
  documented("submissionHold", Object.keys(held.status!.submissionHold!));
  documented("submissionHold.recheck", Object.keys(held.status!.submissionHold!.recheck));
  held.f.expireLease(held.f.r.id);
  const quarantined = (await held.f.api.status(held.f.r.owner, held.f.r.id))!.quarantine!;
  documented("quarantine", Object.keys(quarantined).concat(Object.keys(quarantined.recheck)));
  documented("quarantine.restored", ["restored"]);
});

// Resume after a Review, Revise or Apply call that ended without an accepted result.
async function interruptedApply(t: TestContext, afterReview: RunResult = scoped) {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(afterReview);
  const apply = await run.open("Apply");
  run.cancel();
  await f.api.resume("parent", id);
  return { f, id, apply };
}

test("an interrupted Apply is recorded on resume, with its worker and write grant, and never trusted", async t => {
  const { f, id, apply } = await interruptedApply(t);
  const saved = f.store.get(id);
  assert.equal(saved.args.entry, "review");
  assert.deepEqual({ ...saved.args.interrupted, grant: undefined, trusted: undefined },
    { phase: "Apply", call: apply.call.id, worker: apply.thread, grant: undefined, trusted: undefined });
  assert.equal(saved.args.interrupted!.trusted?.full, "input-hash");
  assert.equal(saved.args.interrupted!.grant?.call, apply.call.id);
  assert.equal(saved.args.interrupted!.grant?.child, apply.thread);
  assert.deepEqual(saved.interrupted, saved.args.interrupted);
  assert.equal(saved.applied, undefined);
  assert.equal(saved.latest?.phase, "Review");
});

test("a Repair interrupted after Verify findings keeps the findings and rechecks for the resumed attempt", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  await (await run.begin("Apply"))(done);
  await (await run.begin("Verify"))(finding);
  await run.open("Apply");
  run.cancel();
  await f.api.resume("parent", id);
  const { args } = f.store.get(id);
  assert.equal(args.interrupted?.phase, "Apply");
  assert.deepEqual((args.prior as { findings: unknown[] }).findings, [issue]);
  assert.deepEqual((args.rechecks?.Verify?.verdict.result as { findings: unknown[] }).findings, [issue]);
});

test("a Revise interrupted after a partial plan edit resumes through the plan-revision path", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  await (await run.begin("Apply"))(blocked, planRevision);
  const revise = await run.open("Revise");
  f.snapshots.value = { ...domainEvidence, meaning: "half edited", full: "half-edited" };
  run.cancel();
  await f.api.resume("parent", id);
  const saved = f.store.get(id);
  assert.equal(saved.args.entry, "revise");
  assert.equal(saved.args.interrupted?.phase, "Revise");
  assert.equal(saved.args.interrupted?.call, revise.call.id);
  const second = await phaseRun(f, id);
  const stages: TestStage[] = [];
  await second.execute(stage => { stages.push(stage); return proceed(stage); });
  assert.deepEqual(stages, ["Revise", "Review", "Apply", "Verify", "Archive"]);
});

test("a resume after an accepted result records no interruption", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  await (await run.begin("Apply"))(done);
  run.cancel();
  await f.api.resume("parent", id);
  const saved = f.store.get(id);
  assert.equal(saved.args.interrupted, undefined);
  assert.equal(saved.interrupted, undefined);
});

test("checked but unimplemented work reaches Apply and Verify with no Review and Revise stall, and the interruption clears", async t => {
  const { f, id } = await interruptedApply(t);
  const second = await phaseRun(f, id);
  const stages: TestStage[] = [];
  const prompts: Record<string, string> = {};
  await second.execute((stage, prompt) => {
    stages.push(stage);
    prompts[stage] ??= prompt;
    if (stage === "Review") return { ...scoped, evidence: "Tasks 1 and 2 are checked but not implemented" };
    if (stage === "Apply") assert.equal(f.store.get(id).interrupted?.phase, "Apply", "still open until Apply is accepted");
    return proceed(stage);
  });
  assert.deepEqual(stages, ["Review", "Apply", "Verify", "Archive"]);
  assert.equal(f.store.get(id).interrupted, undefined);
  assert.equal(stages.filter(stage => stage === "Apply").length, 1);
  assert.match(prompts.Review, /An earlier writer was interrupted before it returned a result/);
  assert.match(prompts.Review, /Set scope and scopeReason on every non-blocked result/);
  assert.match(prompts.Review, /List checked tasks you cannot verify in evidence, not as findings/);
  assert.match(prompts.Apply, /Before editing, inspect the existing diff and checked tasks against tasks\.md and the findings/);
  assert.match(prompts.Apply, /Do not rely on a checkbox you did not verify/);
  assertNoDuplicatedContext(prompts.Apply);
});

test("the interruption prompts appear only when a writer was interrupted", async t => {
  const { run } = await startedRun(t);
  const prompts: string[] = [];
  await run.execute((stage, prompt) => { prompts.push(prompt); return proceed(stage); });
  assert.equal(prompts.length, 4);
  for (const prompt of prompts) assert.doesNotMatch(prompt, /interrupted/i);
});

for (const [name, verdict] of [["beyond-scope", beyond], ["unclassified", clean]] as const)
  test("after an interrupted Apply a " + name + " Review stops on an owner decision with no Revise or Apply", async t => {
    const { f, id, apply } = await interruptedApply(t);
    const second = await phaseRun(f, id);
    const review = { ...verdict, evidence: "Independent report on the interrupted writer" };
    const stages: TestStage[] = [];
    const outcome = await second.execute(stage => { stages.push(stage); return review; });
    assert.deepEqual(stages, ["Review"]);
    assert.equal(outcome.kind, "blocked");
    const saved = f.store.get(id);
    assert.equal(saved.decision?.planRevision, false);
    assert.match(saved.decision!.question, name === "beyond-scope"
      ? /interrupted Apply writer: Changes a named acceptance criterion/ : /Review did not classify the scope/);
    const ownerDecision = (await f.api.status("parent", id))!.decision!;
    assert.deepEqual(ownerDecision, saved.decision);
    assert.ok(ownerDecision.evidence.includes(apply.call.id));
    assert.equal(saved.interrupted?.phase, "Apply");
    assert.equal(saved.applied, undefined);
    // The answer resumes at Review and the interruption is still open until Apply is accepted.
    second.cancel();
    const answer = "Yes, continue";
    f.api.answer("parent", id, saved.args.attempt, ownerDecision.id, answer);
    await f.api.resume("parent", id);
    const next = f.store.get(id);
    assert.equal(next.args.entry, "review");
    assert.equal(next.args.interrupted?.phase, "Apply");
    assert.equal(next.args.answers?.at(-1)?.answer, answer);
    stages.length = 0;
    await (await phaseRun(f, id)).execute((stage, prompt, cleared) => {
      stages.push(stage);
      if (stage === "Review") {
        assert.ok("clearance" in cleared && cleared.clearance);
        assertNoDuplicatedContext(prompt);
        const values = [review.evidence, answer, ...("scopeReason" in review ? [review.scopeReason] : [])];
        for (const value of values) {
          assert.ok(!prompt.includes(value));
          assert.equal(JSON.stringify(cleared).split(value).length - 1, 1, value);
        }
        const reviewCall = second.history.calls[0].id;
        const accepted = cleared.accepted.find(entry => entry.call === reviewCall);
        assert.deepEqual(accepted?.result, review);
        assert.deepEqual(accepted?.blocker, { kind: "decision", decisionId: ownerDecision.id, fromReview: reviewCall });
        assert.deepEqual(cleared.answers, [{ id: ownerDecision.id, answer, kind: undefined, planRevision: false,
          fromReview: reviewCall, interruptedWriter: { phase: "Apply", call: apply.call.id } }]);
        assert.equal(cleared.interrupted?.call, apply.call.id);
      }
      return proceed(stage);
    });
    assert.deepEqual(stages, ["Review", "Apply", "Verify", "Archive"]);
    assert.deepEqual(f.store.get(id).decision, { ...ownerDecision, answer });
  });

test("a result saved before its stock return was lost is not promoted: Review assesses it fresh", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  const apply = await run.open("Apply");
  // Stock kept a verdict that Loop never accepted.
  apply.call.result = done;
  apply.call.status = "succeeded";
  run.cancel();
  await f.api.resume("parent", id);
  const saved = f.store.get(id);
  assert.equal(saved.args.entry, "review");
  assert.equal(saved.args.interrupted?.call, apply.call.id);
  assert.equal(saved.applied, undefined);
  assert.equal(saved.latest?.phase, "Review");
  const stages: TestStage[] = [];
  await (await phaseRun(f, id)).execute(stage => { stages.push(stage); return proceed(stage); });
  assert.deepEqual(stages, ["Review", "Apply", "Verify", "Archive"]);
});

test("an interrupted Review keeps an open Apply interruption, so a beyond-scope Review is still held", async t => {
  const { f, id, apply } = await interruptedApply(t);
  const second = await phaseRun(f, id);
  await second.open("Review");
  second.cancel();
  await f.api.resume("parent", id);
  assert.equal(f.store.get(id).interrupted?.phase, "Apply");
  assert.equal(f.store.get(id).interrupted?.call, apply.call.id);
  const third = await phaseRun(f, id);
  const stages: TestStage[] = [];
  const outcome = await third.execute(stage => { stages.push(stage); return beyond; });
  assert.deepEqual(stages, ["Review"]);
  assert.equal(outcome.kind, "blocked");
  assert.equal(f.store.get(id).interrupted?.phase, "Apply");
  assert.equal(f.store.get(id).applied, undefined);
});

// Reassessment interrupted again keeps the inputs last trusted before the first untrusted write.
const edited = (name: string, extra: object = {}) =>
  ({ ...domainEvidence, full: name, implementation: "code-" + name, completedTasks: ["1.1 box"], ...extra }) as typeof domainEvidence;

async function interruptedEditedApply(t: TestContext) {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  const apply = await run.open("Apply");
  f.snapshots.value = edited("first");
  run.cancel();
  await f.api.resume("parent", id);
  return { f, id, apply };
}
const assignmentOf = (prompt: string) => JSON.parse(/^Assignment (.*)$/m.exec(prompt)![1]);

for (const [name, again] of [["Apply retry", "Apply"], ["fresh Review", "Review"]] as const)
  test("a second interruption of the " + name + " keeps the trusted inputs, findings and inspect-first prompt across a reload", async t => {
    const { f, id } = await interruptedEditedApply(t);
    const first = f.store.get(id);
    assert.equal(first.interrupted?.trusted?.full, "input-hash");
    assert.equal(first.interrupted?.trusted?.implementation, "code");
    assert.equal(first.applied, undefined);
    const reviewed = first.reviewed;
    const second = await phaseRun(f, id);
    if (again === "Apply") {
      await (await second.begin("Review"))(scoped);
      await second.open("Apply");
      f.snapshots.value = edited("second");
    } else {
      await second.open("Review");
    }
    second.cancel();
    await f.reload().resume("parent", id);
    const saved = f.store.get(id);
    assert.equal(saved.interrupted?.phase, again === "Apply" ? "Apply" : "Apply");
    assert.equal(saved.interrupted?.trusted?.full, "input-hash", "never the live inputs");
    assert.equal(saved.interrupted?.trusted?.implementation, "code");
    assert.deepEqual(saved.args.interrupted, saved.interrupted);
    assert.equal(saved.applied, undefined, "a checked box is not accepted progress");
    if (again === "Review") assert.deepEqual(saved.reviewed, reviewed);
    assert.deepEqual(saved.args.rechecks, first.args.rechecks);
    const third = await phaseRun(f, id);
    const prompts: Record<string, string> = {};
    const stages: TestStage[] = [];
    await third.execute((stage, prompt, cleared) => {
      stages.push(stage);
      prompts[stage] ??= prompt;
      if (stage === "Review") assert.equal("interrupted" in cleared && cleared.interrupted?.trusted?.full, "input-hash");
      return proceed(stage);
    });
    assert.deepEqual(stages, ["Review", "Apply", "Verify", "Archive"]);
    assert.match(prompts.Review, /last trusted inputs, the snapshot named interrupted\.trusted/);
    assert.match(prompts.Apply, /Before editing, inspect the existing diff and checked tasks/);
    assert.equal(f.store.get(id).interrupted, undefined);
  });

test("the box an interrupted writer checked stays listed for revisit and is never accepted", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  await run.open("Apply");
  f.snapshots.value = edited("meaning", { meaning: "checked box" });
  run.cancel();
  await f.api.resume("parent", id);
  const saved = f.store.get(id);
  assert.match(saved.decision!.consequence, /1\.1 box/);
  assert.equal(saved.applied, undefined);
  assert.equal(saved.interrupted?.trusted?.full, "input-hash");
});

test("an all-boxes-checked double interruption still reaches Apply, independent Verify findings and no early archive", async t => {
  const { f, id } = await interruptedEditedApply(t);
  const second = await phaseRun(f, id);
  await second.open("Review");
  second.cancel();
  await f.reload().resume("parent", id);
  const third = await phaseRun(f, id);
  const stages: TestStage[] = [];
  let verifies = 0;
  await third.execute(stage => {
    stages.push(stage);
    if (stage === "Verify") return verifies++ ? clean : finding;
    return proceed(stage);
  });
  assert.deepEqual(stages, ["Review", "Apply", "Verify", "Apply", "Verify", "Archive"]);
});

test("a writer that failed before clearance falls back to the last accepted snapshot", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  const reviewed = f.store.get(id).reviewed;
  run.spawn("Apply");
  f.snapshots.value = edited("live");
  run.cancel();
  await f.api.resume("parent", id);
  assert.deepEqual(f.store.get(id).interrupted?.trusted, reviewed);
});

test("an interruption with no trusted inputs is held, and the answer records the live inputs once", async t => {
  const { f, id, run } = await startedRun(t);
  run.spawn("Apply");
  f.snapshots.value = edited("live");
  run.cancel();
  await assert.rejects(f.api.resume("parent", id), /Answer the pending owner decision/);
  const held = f.store.get(id);
  assert.equal(held.args.interrupted, undefined);
  assert.match(held.decision!.consequence, /accepted baseline/);
  await assert.rejects(f.api.resume("parent", id), /Answer the pending decision/);
  f.api.answer("parent", id, held.args.attempt, held.decision!.id, "Yes, continue");
  f.snapshots.value = edited("later");
  await f.api.resume("parent", id);
  const saved = f.store.get(id);
  assert.equal(saved.interrupted?.trusted?.full, "later");
  assert.equal(saved.interrupted?.hold, undefined);
  await (await phaseRun(f, id)).execute((stage, prompt, cleared) => {
    if (stage === "Review") {
      assertNoDuplicatedContext(prompt);
      assert.equal("interrupted" in cleared && cleared.interrupted?.trusted?.full, "later");
    }
    return proceed(stage);
  });
  assert.equal(f.store.get(id).decision?.answer, "Yes, continue");
});

const scopedFinding = { ...finding, scope: "within-scope" as const, scopeReason: "Keeps the approved proposal and criteria" };

async function interruptedRevise(t: TestContext, snapshot?: typeof domainEvidence) {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  await (await run.begin("Apply"))(blocked, planRevision);
  const revise = await run.open("Revise");
  if (snapshot) f.snapshots.value = snapshot;
  run.cancel();
  return { f, id, revise };
}

test("a Revise interruption holds implementation edits for the owner and the answer lets the retry record", async t => {
  const { f, id } = await interruptedRevise(t, edited("impl"));
  await assert.rejects(f.api.resume("parent", id), /Answer the pending owner decision/);
  const held = f.store.get(id);
  f.api.answer("parent", id, held.args.attempt, held.decision!.id, "Yes, continue");
  await f.api.resume("parent", id);
  const saved = f.store.get(id);
  assert.equal(saved.interrupted?.before?.full, "impl");
  const stages: TestStage[] = [];
  await (await phaseRun(f, id)).execute(stage => { stages.push(stage); return proceed(stage); });
  assert.deepEqual(stages.slice(0, 2), ["Revise", "Review"]);
  assert.equal(f.store.get(id).applied?.full, "impl");
});

test("a Revise interruption without implementation edits retries against its own inputs with no hold", async t => {
  const { f, id, revise } = await interruptedRevise(t);
  await f.api.resume("parent", id);
  const saved = f.store.get(id);
  assert.equal(saved.interrupted?.call, revise.call.id);
  assert.equal(saved.interrupted?.before?.full, "input-hash");
  assert.equal(saved.interrupted?.hold, undefined);
  const stages: TestStage[] = [];
  await (await phaseRun(f, id)).execute(stage => { stages.push(stage); return proceed(stage); });
  assert.deepEqual(stages.slice(0, 2), ["Revise", "Review"]);
});

test("a retried Revise is guarded against the interrupted Revise's inputs, not its own clearance", async t => {
  const { f, id } = await interruptedRevise(t);
  await f.api.resume("parent", id);
  // Implementation changes after the resume and before the retry's clearance, so the retry's own `before` contains it.
  f.snapshots.value = edited("after-resume");
  const run = await phaseRun(f, id);
  const result = await run.begin("Revise");
  await assert.rejects(result(done), /Planning changed the implementation or canonical specs/);
});

test("a failed same-run writer cannot establish authority for an information-free repeat", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  const first = await run.open("Apply");
  f.snapshots.value = edited("first-edit");
  run.fail(first.call, "interrupted");
  const replacement = run.spawn("Apply");
  f.snapshots.value = domainEvidence;
  await assert.rejects(replacement.phase({ action: "begin", roots: [workspace.checkout] }), /no machine proof/);
  assert.equal(f.store.get(id).clearance?.call, first.call.id);
  f.snapshots.value = edited("first-edit");
  await assert.rejects(replacement.phase({ action: "begin", roots: [workspace.checkout] }), /no machine proof/);
  assert.equal(f.store.get(id).clearance?.call, first.call.id);
});

test("a retry after a blocked writer verdict carries the original", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  const first = await run.open("Apply");
  const original = f.store.get(id).clearance!.before;
  f.snapshots.value = { ...domainEvidence, implementation: "unfinished", full: "changed" };
  const response = await first.phase({ action: "result", result: { ...blocked, retryable: true }, decision: question });
  Object.assign(first.call, { status: "succeeded", result: stockPhaseResult(response) });
  await run.open("Apply");
  const clearance = f.store.get(id).clearance!;
  assert.notEqual(clearance.call, first.call.id);
  assert.deepEqual(clearance.original, original);
  assert.equal(clearance.before.full, "changed");
});

test("a later Apply after an accepted result has no original", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  await (await run.begin("Apply"))(done);
  await (await run.begin("Verify"))(finding);
  await run.open("Apply");
  assert.equal(f.store.get(id).clearance!.original, undefined);
});

test("a Revise with no clearance over an open Apply interruption is held, and the answer records the live inputs once", async t => {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  await run.open("Apply");
  f.snapshots.value = edited("apply-edit");
  run.cancel();
  await f.api.resume("parent", id);
  const second = await phaseRun(f, id);
  await (await second.begin("Review"))(scopedFinding);
  second.spawn("Revise");
  f.snapshots.value = edited("revise-edit");
  second.cancel();
  await assert.rejects(f.api.resume("parent", id), /Answer the pending owner decision/);
  const held = f.store.get(id);
  assert.match(held.decision!.question, /No inputs from before/);
  await assert.rejects(f.api.resume("parent", id), /Answer the pending decision/);
  f.api.answer("parent", id, held.args.attempt, held.decision!.id, "Yes, continue");
  await f.api.resume("parent", id);
  const saved = f.store.get(id);
  assert.equal(saved.interrupted?.phase, "Revise");
  assert.equal(saved.interrupted?.before?.full, "revise-edit");
  assert.equal(saved.interrupted?.trusted?.full, "input-hash");
  assert.equal(saved.interrupted?.hold, undefined);
  assert.equal(saved.applied, undefined);
  const third = await phaseRun(f, id);
  await (await third.begin("Revise"))(done);
  assert.equal(f.store.get(id).interrupted?.trusted?.full, "input-hash");
});

async function applyThenFindingsThenRevise(t: TestContext, interruptRevise: boolean, unsafeEdit?: "implementation" | "mainSpecs") {
  const { f, id, run } = await startedRun(t);
  await (await run.begin("Review"))(scoped);
  await (await run.begin("Apply"))({ ...blocked, retryable: true });
  await run.open("Apply");
  f.snapshots.value = edited("apply-edit");
  run.cancel();
  await f.api.resume("parent", id);
  const second = await phaseRun(f, id);
  await (await second.begin("Review"))(scopedFinding);
  const revise = interruptRevise ? await second.open("Revise") : undefined;
  if (unsafeEdit) f.snapshots.value = { ...f.snapshots.value, full: "untrusted revision", [unsafeEdit]: "untrusted revision" };
  if (revise) second.cancel(); else await (await second.begin("Revise"))(done);
  return { f, id, revise };
}

test("a Revise run while an Apply interruption is open records its result and keeps the interruption", async t => {
  const { f, id } = await applyThenFindingsThenRevise(t, false);
  const saved = f.store.get(id);
  assert.equal(saved.interrupted?.phase, "Apply");
  assert.equal(saved.interrupted?.trusted?.full, "input-hash");
});

test("a Revise interrupted over an open Apply interruption keeps the original trusted inputs, and its retry records", async t => {
  const { f, id, revise } = await applyThenFindingsThenRevise(t, true);
  await f.api.resume("parent", id);
  const saved = f.store.get(id);
  assert.equal(saved.interrupted?.phase, "Revise");
  assert.equal(saved.interrupted?.call, revise!.call.id);
  assert.equal(saved.interrupted?.trusted?.full, "input-hash");
  assert.equal(saved.interrupted?.before?.full, "apply-edit");
  assert.equal(saved.interrupted?.hold, undefined);
  const third = await phaseRun(f, id);
  await (await third.begin("Revise"))(done);
  assert.equal(f.store.get(id).interrupted?.trusted?.full, "input-hash");
});

for (const field of ["implementation", "mainSpecs"] as const) {
  test("interrupted Revise refuses a " + field + " edit before or during its continuation", async t => {
    const first = await applyThenFindingsThenRevise(t, true, field);
    await assert.rejects(first.f.api.resume("parent", first.id), /Answer the pending owner decision/);
    const held = first.f.store.get(first.id);
    assert.equal(held.interrupted?.trusted?.full, "input-hash");
    assert.equal(held.interrupted?.before?.full, "apply-edit");
    assert.match(held.decision?.evidence ?? "", /Implementation or canonical specs differ/);
    const second = await applyThenFindingsThenRevise(t, true);
    await second.f.api.resume("parent", second.id);
    const continuation = await phaseRun(second.f, second.id);
    const revise = await continuation.begin("Revise");
    second.f.snapshots.value = { ...second.f.snapshots.value, full: "changed scope", [field]: "changed scope" };
    await assert.rejects(revise(done), /Planning changed the implementation or canonical specs/);
    assert.equal(second.f.store.get(second.id).interrupted?.trusted?.full, "input-hash");
  });
}

// Durable owner stop: the stop persists first and wins over every automatic path.
test("an owner stop persists and cancels while a peer holds the shared archive intent", async t => {
  const { api, store, stock, r, h } = closeFixture(t);
  const shared = { ...workspace, checkout: "/peer", changeDir: workspace.changeDir + "-peer" };
  const b = store.create({ ...target, owner: "peer", workspace: shared }, { ...request, change: "peer" }).record;
  store.update(b, row => { row.workflowId = "peer-run"; });
  const bound = store.get(b.id);
  store.reserve(bound, { id: "protected", destination: "/archive/peer" } as NonNullable<typeof b.intent>, 4567, store.rootGeneration(bound));
  const held = store.get(b.id);
  const stops: string[] = [];
  stock.stop = async (id: string) => { stops.push(id); return {}; };
  await api.stop(r.owner, r.id);
  assert.equal(store.get(r.id).ownerStopped, true);
  assert.deepEqual(stops, [h.run.id]);
  assert.deepEqual(store.get(b.id), held);
});

test("an owner stop during the recovery recheck launches nothing and charges no recovery slot", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  await f.api.status("parent", id);
  t.mock.timers.setTime(failedAt + 60_000);
  let stopped = false;
  f.hooks.snapshot = async () => {
    if (!stopped && f.store.get(id).submission?.reason === "recovery") {
      stopped = true;
      await f.api.stop("parent", id);
    }
    return f.snapshots.value;
  };
  await f.api.advance("parent", runId);
  assert.equal(stopped, true);
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).ownerStopped, true);
  assert.ok(!f.store.get(id).recoveryBudget?.used);
  assert.notEqual(f.store.get(id).submission?.state, "dispatching");
  await f.reload().advance("parent", runId);
  assert.equal(f.dispatches.length, 1);
});

test("an owner stop during an ordinary resume's qualification launches nothing", async t => {
  const { f, id } = await deferredApply(t);
  await f.api.status("parent", id);
  let stopped = false;
  f.hooks.version = async () => {
    if (!stopped) {
      stopped = true;
      await f.api.stop("parent", id);
    }
    return "0.52.0";
  };
  await f.api.resume("parent", id).catch(() => {});
  assert.equal(stopped, true);
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).ownerStopped, true);
  assert.ok(!f.store.get(id).recoveryBudget?.used);
});

// A stop that wins against a launch keeps the late run for inspection and cancels it.
async function stoppedLaunch(t: TestContext, during: "launch" | "history", unverified?: "throws" | "mismatch") {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const stops: string[] = [];
  f.stock.stop = async (runId: string) => { stops.push(runId); return {}; };
  const entered = gate();
  const barrier = gate();
  let late: string | undefined;
  const launch = f.stock.launch;
  f.stock.launch = async (...args) => {
    const acknowledgement = await launch(...args) as { runId: string };
    late = acknowledgement.runId;
    if (during === "launch") await f.api.stop("parent", id);
    return acknowledgement;
  };
  const history = f.stock.history;
  f.stock.history = async (runId, complete) => {
    if (runId !== late) return history(runId, complete);
    if (during === "history") { entered.open(); await barrier.wait; }
    if (unverified === "throws") throw Error("history unavailable");
    const observed = await history(runId, complete);
    return unverified === "mismatch" ? { ...observed, run: { ...observed.run, environmentId: "elsewhere" } } : observed;
  };
  const advancing = f.api.advance("parent", run.history.run.id);
  if (during === "history") {
    await entered.wait;
    await f.api.stop("parent", id);
    barrier.open();
  }
  await advancing;
  return { f, id, run, stops, late: late! };
}
async function assertStoppedLaunch(t: TestContext, ...args: [Parameters<typeof stoppedLaunch>[1], Parameters<typeof stoppedLaunch>[2]?]) {
  const { f, id, run, stops, late } = await stoppedLaunch(t, ...args);
  const saved = f.store.get(id);
  assert.equal(saved.ownerStopped, true);
  assert.deepEqual(stops, [late]);
  assert.equal(saved.cancellation?.runId, late);
  assert.equal(saved.cancellation?.error, undefined);
  const bound = args[1] === undefined;
  assert.equal(saved.workflowId, bound ? late : undefined);
  assert.equal(saved.submission?.state, bound ? "bound" : "acknowledged");
  const count = f.dispatches.length;
  await assert.rejects(phaseRun(f, id).then(successor => successor.open("Revise")));
  await f.reload().advance("parent", run.history.run.id);
  await f.reload().status("parent", id);
  assert.equal(f.dispatches.length, count);
  assert.deepEqual(stops, [late]);
}
test("a stop inside the launch binds the late run for inspection only and cancels it", t => assertStoppedLaunch(t, "launch"));
test("a stop between acknowledgement and binding binds the run for inspection only and cancels it", t => assertStoppedLaunch(t, "history"));
test("a stop inside the launch cancels the acknowledged run when its history read throws", t => assertStoppedLaunch(t, "launch", "throws"));
test("a stop inside the launch cancels the acknowledged run when its history mismatches", t => assertStoppedLaunch(t, "launch", "mismatch"));

test("cancellation reconciliation surfaces a persistence fault and retains the stopped checkout", async t => {
  const { api, store, db, r, h } = closeFixture(t);
  h.run.status = "running";
  await api.stop(r.owner, r.id);
  const saved = store.get(r.id);
  assert.equal(saved.cancellation?.state, "acknowledged");
  h.run.status = "cancelled";
  db.exec("CREATE TRIGGER fail_cancellation_clear BEFORE UPDATE ON workflow_handoffs BEGIN SELECT RAISE(ABORT, 'fixture write failure'); END");
  await assert.rejects(api.status(r.owner, r.id), /fixture write failure/);
  assert.deepEqual(store.get(r.id), saved);
  assert.equal(store.get(r.id).closed, undefined);
  db.exec("DROP TRIGGER fail_cancellation_clear");
  assert.equal((await api.status(r.owner, r.id))?.cancellation, undefined);
});

test("an unreachable stock leaves the stop in force and records the outstanding cancellation until it is retried", async t => {
  for (const retry of ["status", "stop", "advance"] as const) {
    const { api, store, stock, r, h } = closeFixture(t);
    h.run.status = "running";
    const stops: string[] = [];
    let reachable = false;
    stock.stop = async (runId: string) => { stops.push(runId); if (!reachable) throw Error("connect ECONNREFUSED"); return {}; };
    const command = "bb openspec-loop stop " + r.id + " --json";
    const stopped = await api.stop(r.owner, r.id);
    assert.equal(store.get(r.id).ownerStopped, true);
    assert.match(store.get(r.id).cancellation!.error!, /ECONNREFUSED/);
    assert.equal(stopped.cancellation?.runId, h.run.id);
    assert.equal(stopped.cancellation?.retry, command);
    const again = (): Promise<{ cancellation?: { error?: string; retry?: string } }> =>
      retry === "status" ? api.status(r.owner, r.id) as never
        : retry === "stop" ? api.stop(r.owner, r.id) as never : api.advance(r.owner, h.run.id) as never;
    assert.equal((await again()).cancellation?.retry, command);
    assert.equal(stops.length, 2);
    reachable = true;
    const cleared = await again();
    assert.equal(cleared.cancellation?.error, undefined);
    assert.equal(cleared.cancellation?.retry, undefined);
    assert.equal(stops.length, 3);
    await again();
    assert.equal(stops.length, 3);
    h.run.status = "cancelled";
    assert.equal((await api.status(r.owner, r.id))?.cancellation, undefined);
    assert.equal(store.get(r.id).cancellation, undefined);
    assert.equal(store.get(r.id).ownerStopped, true);
    assert.equal(stops.length, 3);
  }
});

// A cancellation request that never reached stock stays pending, and is rechecked once its claim expires.
async function pendingStop(t: TestContext) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: clock });
  const { f, id, run } = await startedRun(t, true);
  const runId = run.history.run.id;
  const stops: string[] = [];
  const entered = gate();
  const release = gate();
  f.stock.stop = async (stopped: string) => { stops.push(stopped); entered.open(); await release.wait; return {}; };
  void f.api.stop("parent", id);
  await entered.wait;
  const working = async (stopped: string) => { stops.push(stopped); return {}; };
  f.stock.stop = working;
  return { f, id, runId, stops, release, working };
}
const retryCommand = (id: string) => "bb openspec-loop stop " + id + " --json";

// The owner receives the stock reply to the request this invocation sent, never a cached or foreign one.
function stopReplyFixture(t: TestContext, replies: Array<unknown | Error>) {
  const fixture = closeFixture(t);
  fixture.h.run.status = "running";
  const stops: string[] = [];
  fixture.stock.stop = async (id: string) => {
    stops.push(id);
    const next = replies[stops.length - 1];
    if (next instanceof Error) throw next;
    return next as never;
  };
  return { ...fixture, stops };
}
test("an owner stop returns the stock reply beside the Loop report and a repeat sends and replays nothing", async t => {
  const { api, r, h, stops, store } = stopReplyFixture(t, [{ stopped: true, runId: "stock-fixture-run" }]);
  const first = await api.stop(r.owner, r.id) as Record<string, unknown>;
  assert.equal(first.stopped, true);
  assert.equal(first.runId, "stock-fixture-run");
  assert.equal(first.handoff, r.id);
  assert.equal((first.cancellation as { state: string }).state, "acknowledged");
  assert.deepEqual(stops, [h.run.id]);
  const again = await api.stop(r.owner, r.id) as Record<string, unknown>;
  assert.equal(again.stopped, undefined);
  assert.equal(again.runId, undefined);
  assert.equal((again.cancellation as { state: string }).state, "acknowledged");
  assert.equal(stops.length, 1);
  assert.equal(store.get(r.id).ownerStopped, true);
  assert.equal((await api.status(r.owner, r.id) as Record<string, unknown>).stopped, undefined);
});
test("an owner stop keeps an explicit false and an absent stopped value as stock sent them", async t => {
  const explicit = stopReplyFixture(t, [{ stopped: false }]);
  assert.equal((await explicit.api.stop(explicit.r.owner, explicit.r.id) as Record<string, unknown>).stopped, false);
  const absent = stopReplyFixture(t, [{}]);
  const report = await absent.api.stop(absent.r.owner, absent.r.id) as Record<string, unknown>;
  assert.equal("stopped" in report, false);
  assert.equal((report.cancellation as { state: string }).state, "acknowledged");
});
test("Loop's own report fields win a name that the stock stop reply shares", async t => {
  const { api, r } = stopReplyFixture(t, [{ handoff: "other", cancellation: "stock", stopped: true }]);
  const report = await api.stop(r.owner, r.id) as Record<string, unknown>;
  assert.equal(report.handoff, r.id);
  assert.equal((report.cancellation as { state: string }).state, "acknowledged");
  assert.equal(report.stopped, true);
});
test("a failed stop dispatch reports no stock reply and its successful owner retry returns the actual one", async t => {
  const { api, r, stops, store } = stopReplyFixture(t, [new Error("stock unreachable"), { stopped: true }]);
  const failed = await api.stop(r.owner, r.id) as Record<string, unknown>;
  assert.equal("stopped" in failed, false);
  assert.match((failed.cancellation as { error: string }).error, /stock unreachable/);
  const retried = await api.stop(r.owner, r.id) as Record<string, unknown>;
  assert.equal(retried.stopped, true);
  assert.equal(stops.length, 2);
  assert.equal(store.get(r.id).cancellation?.state, "acknowledged");
  const repeat = await api.stop(r.owner, r.id) as Record<string, unknown>;
  assert.equal("stopped" in repeat, false);
  assert.equal(stops.length, 2);
});
test("a stop request cleared by a concurrent terminal check still returns its own stock reply", async t => {
  const { api, r, stock, store } = stopReplyFixture(t, []);
  stock.stop = async () => {
    store.cancel(r.id, v => { delete v.cancellation; });
    return { stopped: true } as never;
  };
  const report = await api.stop(r.owner, r.id) as Record<string, unknown>;
  assert.equal(report.stopped, true);
});
test("a stock reply to a superseded stop request is not returned", async t => {
  const { api, r, stock, store } = stopReplyFixture(t, []);
  let enter!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const released = new Promise<void>(resolve => { release = resolve; });
  stock.stop = async () => { enter(); await released; return { stopped: true } as never; };
  const pending = api.stop(r.owner, r.id) as Promise<Record<string, unknown>>;
  await entered;
  // A newer record replaces this request's token while stock's answer is still in flight.
  store.cancel(r.id, v => { v.cancellation = { ...v.cancellation!, token: "newer", state: "pending" }; });
  release();
  const report = await pending;
  assert.equal("stopped" in report, false);
  assert.equal(store.get(r.id).cancellation?.token, "newer");
});

test("a stop interrupted before stock answers is pending, then re-sent once after its claim expires and a reload", async t => {
  const { f, id, runId, stops } = await pendingStop(t);
  assert.equal(f.store.get(id).cancellation?.state, "pending");
  t.mock.timers.setTime(clock + 24 * 3_600_000);
  f.reload();
  const first = await f.api.status("parent", id);
  assert.deepEqual(stops, [runId, runId]);
  assert.equal(first?.cancellation?.state, "acknowledged");
  assert.equal(first?.cancellation?.retry, undefined);
  await f.api.status("parent", id);
  assert.equal(stops.length, 2);
  assert.equal(f.store.get(id).ownerStopped, true);
  assert.equal(f.dispatches.length, 1);
});

test("a pending cancellation under an unexpired claim shows no retry and is not re-sent; it is retried after expiry or a thrown error", async t => {
  const { f, id, stops } = await pendingStop(t);
  const [a, b] = await Promise.all([f.api.status("parent", id), f.api.status("parent", id)]);
  assert.equal(stops.length, 1);
  for (const report of [a, b]) {
    assert.equal(report?.cancellation?.state, "pending");
    assert.equal(report?.cancellation?.retry, undefined);
  }
  t.mock.timers.setTime(clock + 60_000);
  const expired = await f.api.status("parent", id);
  assert.equal(stops.length, 2);
  assert.equal(expired?.cancellation?.state, "acknowledged");
  assert.equal(expired?.cancellation?.retry, undefined);
  // A thrown request is outstanding at once, with its retry, and the next check re-sends it once.
  const failing = await pendingStop(t);
  failing.f.stock.stop = async (stopped: string) => { failing.stops.push(stopped); throw Error("connect ECONNREFUSED"); };
  t.mock.timers.setTime(clock + 60_000);
  const thrown = await failing.f.api.status("parent", failing.id);
  assert.equal(thrown?.cancellation?.state, "pending");
  assert.equal(thrown?.cancellation?.retry, retryCommand(failing.id));
  failing.f.stock.stop = failing.working;
  const fixed = await failing.f.api.status("parent", failing.id);
  assert.equal(fixed?.cancellation?.state, "acknowledged");
  assert.equal(fixed?.cancellation?.retry, undefined);
  assert.equal(failing.stops.length, 3);
});

test("a run that became terminal while the stop was pending clears the record without a request", async t => {
  const { f, id, runId, stops } = await pendingStop(t);
  Object.assign((await f.stock.history(runId)).run, { status: "cancelled" });
  t.mock.timers.setTime(clock + 60_000);
  assert.equal((await f.api.status("parent", id))?.cancellation, undefined);
  assert.equal(f.store.get(id).cancellation, undefined);
  assert.equal(stops.length, 1);
});

test("a repeated stop on a run that became terminal sends no request and clears the record", async t => {
  const { f, id, runId, stops } = await pendingStop(t);
  Object.assign((await f.stock.history(runId)).run, { status: "cancelled" });
  t.mock.timers.setTime(clock + 60_000);
  const stopped = await f.api.stop("parent", id);
  assert.equal(stops.length, 1);
  assert.equal(stopped?.cancellation, undefined);
  assert.equal(f.store.get(id).cancellation, undefined);
});

test("an acknowledged stop is not re-sent by status, stop or advance, and clearance stays refused", async t => {
  const { f, id, runId, stops } = await pendingStop(t);
  t.mock.timers.setTime(clock + 60_000);
  await f.api.status("parent", id);
  assert.equal(stops.length, 2);
  t.mock.timers.setTime(clock + 24 * 3_600_000);
  await f.api.status("parent", id);
  await f.api.stop("parent", id);
  await f.api.advance("parent", runId);
  assert.equal(stops.length, 2);
  assert.ok(stops.every(stopped => stopped === runId));
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).ownerStopped, true);
});

test("a late response from a superseded stop request cannot change the newer record", async t => {
  const { f, id, release } = await pendingStop(t);
  const first = f.store.get(id).cancellation!.token;
  t.mock.timers.setTime(clock + 60_000);
  const second = await f.api.status("parent", id);
  assert.equal(second?.cancellation?.state, "acknowledged");
  const newer = f.store.get(id).cancellation;
  assert.notEqual(newer?.token, first);
  release.open();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.store.get(id).cancellation, newer);
});

// A delayed stock read of an earlier stopped run must not re-send, replace or clear a newer run's cancellation.
for (const stale of ["running", "cancelled"] as const) test(`a delayed ${stale} read of an earlier stopped run leaves the newer run's cancellation unchanged`, async t => {
  const { f, id, run } = await startedRun(t, true);
  const a = run.history.run.id;
  const stops: string[] = [];
  f.stock.stop = async (runId: string) => { stops.push(runId); return {}; };
  await f.api.stop("parent", id);
  const history = f.stock.history;
  const entered = gate();
  const barrier = gate();
  let held = false;
  f.stock.history = async (runId, complete) => {
    if (runId !== a || held) return history(runId, complete);
    held = true;
    const snapshot = structuredClone(await history(runId, complete));
    snapshot.run.status = stale;
    entered.open();
    await barrier.wait;
    return snapshot;
  };
  const reading = f.reload().status("parent", id);
  await entered.wait;
  run.cancel();
  const resumed = await f.api.resume("parent", id);
  const b = resumed!.workflowId!;
  assert.notEqual(b, a);
  await f.api.stop("parent", id);
  const newer = f.store.get(id).cancellation;
  assert.equal(newer?.runId, b);
  assert.equal(newer?.state, "acknowledged");
  barrier.open();
  await reading;
  assert.deepEqual(f.store.get(id).cancellation, newer);
  assert.deepEqual(stops, [a, b]);
});

test("external cancellation starts no successor, and explicit resume after a stop clears the stop and its cancellation", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  await f.api.status("parent", id);
  Object.assign((await f.stock.history(runId)).run, { status: "cancelled" });
  t.mock.timers.setTime(failedAt + 60_000);
  await f.api.advance("parent", runId);
  assert.equal(f.dispatches.length, 1);
  const accepted = await acceptedRevision(t);
  completedRun(accepted.run);
  Object.assign(accepted.run.history.run, { status: "cancelled" });
  await accepted.f.api.advance("parent", accepted.run.history.run.id);
  assert.equal(accepted.f.dispatches.length, 1);
  const again = await deferredApply(t);
  await again.f.api.status("parent", again.id);
  await again.f.api.stop("parent", again.id);
  assert.equal(again.f.store.get(again.id).cancellation?.runId, again.runId);
  const resumed = await again.f.api.resume("parent", again.id);
  assert.ok(resumed?.workflowId);
  const saved = again.f.store.get(again.id);
  assert.equal(saved.ownerStopped, undefined);
  assert.equal(saved.cancellation, undefined);
  assert.equal(again.f.dispatches.length, 2);
});

// Background coordinator: the same guarded transitions as the owning parent, without a parent turn.
type Row = ReturnType<ReturnType<typeof harness>["store"]["get"]>;
test("a due deferred outage launches exactly one successor with no parent advance", async t => {
  const { f, id, failedAt } = await deferredApply(t);
  await f.api.status("parent", id);
  t.mock.timers.setTime(failedAt + 59_999);
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 1);
  t.mock.timers.setTime(failedAt + 60_000);
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
  await f.api.reconcile();
  await f.reload().reconcile();
  assert.equal(f.dispatches.length, 2);
});

test("an accepted revision's completed run advances once in the background and a later parent advance starts nothing", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
  const successor = f.store.get(id);
  assert.equal(successor.args.entry, "revise");
  await f.api.reconcile();
  await f.api.advance("parent", run.history.run.id);
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).args.attempt, successor.args.attempt);
});

test("a parent advance after a background revision reports the saved successor without a launch", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
  const saved = f.store.get(id);
  const receipt = await f.api.advance("parent", run.history.run.id);
  assert.equal(f.dispatches.length, 2);
  assert.equal(receipt.workflowId, saved.workflowId);
  assert.notEqual(receipt.workflowId, run.history.run.id);
  const status = (await f.api.status("parent", id))!;
  assert.equal(receipt.stockStatus, status.stockStatus);
  assert.equal(receipt.phase, status.phase);
});

test("a parent advance after a background recovery reports the saved successor without a launch", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  t.mock.timers.setTime(failedAt + 60_000);
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
  const saved = f.store.get(id);
  const receipt = await f.api.advance("parent", runId);
  assert.equal(f.dispatches.length, 2);
  assert.equal(receipt.workflowId, saved.workflowId);
  assert.notEqual(receipt.workflowId, runId);
  const status = (await f.api.status("parent", id))!;
  assert.equal(receipt.stockStatus, status.stockStatus);
  assert.equal(receipt.phase, status.phase);
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
});

test("a scheduled recovery says background reconciliation starts it once due", async t => {
  const { f, runId } = await deferredApply(t);
  const early = await f.api.advance("parent", runId);
  assert.equal(early.recovery?.kind, "scheduled");
  assert.match(early.recovery!.instruction, /Background reconciliation starts it once due; the owning parent may also run this command then\. No owner action is required before then\.$/);
  assert.doesNotMatch(early.recovery!.instruction, /Run this command once it is due/);
});

test("a running run gets nothing from the background pass", async t => {
  const { f, id } = await startedRun(t, true);
  const before = f.store.get(id);
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 1);
  assert.deepEqual(f.store.get(id), before);
});

test("an archived, deleted or unknown owner gets no background submission and a visible reason", async t => {
  const owners = { archived: () => ({ archivedAt: 1 }), deleted: () => ({ deletedAt: 1 }),
    unknown: () => { throw Error("connect ECONNREFUSED"); } };
  for (const [state, hook] of Object.entries(owners)) {
    const { f, id, run } = await acceptedRevision(t);
    completedRun(run);
    f.hooks.thread = thread => thread === "parent" ? hook() : undefined;
    await f.api.reconcile();
    assert.equal(f.dispatches.length, 1, state);
    const saved = f.store.get(id).reconciliation;
    assert.match(saved!.reason, new RegExp("owning parent thread is " + state), state);
    assert.equal(saved!.nextCheckAt, saved!.at + 60_000);
    assert.equal((await f.api.status("parent", id))?.reconciliation?.reason, saved!.reason);
  }
});

test("a stopped, closed, pending-decision and no-policy handoff each get no background submission", async t => {
  for (const mutate of [
    (v: Row) => { v.ownerStopped = true; },
    (v: Row) => { v.closed = true; },
    (v: Row) => { v.decision = { id: "d", question: "q", evidence: "e", consequence: "c", kind: "routine" as const, planRevision: false }; },
    (v: Row) => { delete v.args.recovery; },
  ]) {
    const { f, id, failedAt } = await deferredApply(t);
    await f.api.status("parent", id);
    t.mock.timers.setTime(failedAt + 60_000);
    f.store.update(f.store.get(id), mutate);
    await f.api.reconcile();
    assert.equal(f.dispatches.length, 1);
  }
});

test("a stopped handoff with an outstanding cancellation is re-requested exactly once", async t => {
  const { f, id, run } = await startedRun(t, true);
  const runId = run.history.run.id;
  const stops: string[] = [];
  let reachable = false;
  f.stock.stop = async (stopped: string) => { stops.push(stopped); if (!reachable) throw Error("connect ECONNREFUSED"); return {}; };
  await f.api.stop("parent", id);
  assert.match(f.store.get(id).cancellation!.error!, /ECONNREFUSED/);
  reachable = true;
  await f.api.reconcile();
  await f.api.reconcile();
  assert.deepEqual(stops, [runId, runId]);
  assert.equal(f.store.get(id).cancellation?.state, "acknowledged");
  assert.equal(f.dispatches.length, 1);
});

test("a bound terminal Archive run with an archive intent is reconciled through the intent path without submissions", async t => {
  const { api, store, r, hooks, dispatches, reads } = closeFixture(t, "Archive");
  const intent = { id: "intent", destination: "/archive/feature" } as NonNullable<typeof r.intent>;
  store.reserve(r, intent, 4321, store.rootGeneration(r));
  hooks.observe = () => archiveOutcome(store.get(r.id), "success");
  await api.reconcile();
  assert.equal(dispatches.length, 0);
  assert.equal(reads.filter(method => method === "observe").length, 1);
  assert.ok(!reads.includes("archive"));
  assert.ok(store.get(r.id).outcome);
});

test("a stock-cancelled run, changed scope and a non-transient failure get no background submission", async t => {
  const accepted = await acceptedRevision(t);
  completedRun(accepted.run);
  Object.assign(accepted.run.history.run, { status: "cancelled" });
  await accepted.f.api.reconcile();
  assert.equal(accepted.f.dispatches.length, 1);
  const scope = await deferredApply(t);
  await scope.f.api.status("parent", scope.id);
  t.mock.timers.setTime(scope.failedAt + 60_000);
  scope.f.hooks.snapshot = () => scope.f.dispatches.length === 1 && scope.f.store.get(scope.id).submission?.reason === "recovery"
    ? { ...domainEvidence, full: "changed after reserve" } : scope.f.snapshots.value;
  await scope.f.api.reconcile();
  assert.equal(scope.f.dispatches.length, 1);
  assert.equal(scope.f.store.get(scope.id).recoveryBudget, undefined);
  assert.equal((await scope.f.api.status("parent", scope.id))?.recovery?.kind, "advance");
  const failure = await deferredApply(t, "tool output: getaddrinfo ENOTFOUND api.example.com", null);
  t.mock.timers.setTime(failure.failedAt + 365 * 24 * 3_600_000);
  await failure.f.api.reconcile();
  assert.equal(failure.f.dispatches.length, 1);
  assert.equal(failure.f.store.get(failure.id).recoveryBudget, undefined);
});

test("an incompatible frozen model selection gets no background submission and charges no slot", async t => {
  const { f, id, failedAt } = await deferredApply(t);
  await f.api.status("parent", id);
  t.mock.timers.setTime(failedAt + 60_000);
  f.hooks.models = () => { throw Error("the pinned model is retired"); };
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).recoveryBudget, undefined);
  delete f.hooks.models;
  t.mock.timers.setTime(failedAt + 120_000);
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
});

// Races: each transition dispatches at most once and a newer run is never changed.
test("overlapping reconcile calls share one pass and dispatch once", async t => {
  const { f, failedAt } = await deferredApply(t);
  t.mock.timers.setTime(failedAt + 60_000);
  const entered = gate();
  const release = gate();
  const launch = f.stock.launch;
  f.stock.launch = async (...args) => { entered.open(); await release.wait; return launch(...args); };
  const first = f.api.reconcile();
  await entered.wait;
  const second = f.api.reconcile();
  release.open();
  await Promise.all([first, second]);
  assert.equal(f.dispatches.length, 2);
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
});

test("reconcile overlapping a parent advance of the same run starts one successor", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const runId = run.history.run.id;
  const entered = gate();
  const release = gate();
  let held = false;
  f.hooks.snapshot = async () => {
    if (!held) { held = true; entered.open(); await release.wait; }
    return f.snapshots.value;
  };
  const parent = f.api.advance("parent", runId).catch(() => undefined);
  await entered.wait;
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
  const successor = f.store.get(id);
  release.open();
  await parent;
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).args.attempt, successor.args.attempt);
});

test("reconcile overlapping a manual resume dispatches at most one successor", async t => {
  const { f, id, failedAt } = await deferredApply(t);
  await f.api.status("parent", id);
  t.mock.timers.setTime(failedAt + 60_000);
  const entered = gate();
  const release = gate();
  let held = false;
  f.hooks.snapshot = async () => {
    if (!held) { held = true; entered.open(); await release.wait; }
    return f.snapshots.value;
  };
  const resuming = f.api.resume("parent", id).catch(() => undefined);
  await entered.wait;
  await f.api.reconcile();
  release.open();
  await resuming;
  assert.equal(f.dispatches.length, 2);
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
});

test("a delayed advance notice for the older run after the coordinator launched the successor changes nothing", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  await f.api.reconcile();
  const successor = f.store.get(id);
  assert.equal(f.dispatches.length, 2);
  await f.api.advance("parent", run.history.run.id);
  await f.reload().advance("parent", run.history.run.id);
  assert.equal(f.dispatches.length, 2);
  assert.deepEqual(f.store.get(id), successor);
  const due = await deferredApply(t);
  await due.f.api.status("parent", due.id);
  t.mock.timers.setTime(due.failedAt + 60_000);
  await due.f.api.reconcile();
  const launched = due.f.store.get(due.id);
  await due.f.api.advance("parent", due.runId);
  assert.equal(due.f.dispatches.length, 2);
  assert.deepEqual(due.f.store.get(due.id), launched);
});

// Failure handling: a pass records why it could not reconcile, keeps every claim and retries later.
const flush = () => new Promise(resolve => setImmediate(resolve));
async function drain(t: TestContext, pass: Promise<void>) {
  let done = false;
  void pass.then(() => { done = true; }, () => { done = true; });
  while (!done) { await flush(); t.mock.timers.tick(120_000); }
  await pass;
}
test("a throwing stock history read records a reason and next check, keeps claims, and a later pass retries and clears it", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  await f.api.status("parent", id);
  t.mock.timers.setTime(failedAt + 60_000);
  const history = f.stock.history;
  f.stock.history = async () => { throw Error("connect ECONNREFUSED"); };
  const before = f.store.get(id);
  await f.api.reconcile();
  const saved = f.store.get(id);
  assert.match(saved.reconciliation!.reason, /ECONNREFUSED/);
  assert.equal(saved.reconciliation!.nextCheckAt, saved.reconciliation!.at + 60_000);
  assert.deepEqual({ ...saved, reconciliation: undefined }, { ...before, reconciliation: undefined });
  assert.equal(f.dispatches.length, 1);
  assert.equal((await f.api.status("parent", id))?.reconciliation?.reason, saved.reconciliation!.reason);
  f.stock.history = history;
  t.mock.timers.setTime(saved.reconciliation!.nextCheckAt);
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).reconciliation, undefined);
  assert.equal(f.store.get(id).workflowId === runId, false);
});

test("a never-resolving read is bounded at 120 seconds, skipped while unsettled, and retried once it settles", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  await f.api.status("parent", id);
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: failedAt + 60_000 });
  const history = f.stock.history;
  const hold = gate();
  let reads = 0;
  f.stock.history = async (run, complete) => {
    if (run === runId) { reads++; await hold.wait; }
    return history(run, complete);
  };
  await drain(t, f.api.reconcile());
  assert.equal(reads, 1);
  const first = f.store.get(id).reconciliation!;
  assert.match(first.reason, /exceeded 120 seconds/);
  assert.equal(first.nextCheckAt, first.at + 60_000);
  assert.equal(f.dispatches.length, 1);
  await drain(t, f.api.reconcile());
  assert.equal(reads, 1);
  assert.deepEqual(f.store.get(id).reconciliation, first);
  assert.equal(f.dispatches.length, 1);
  hold.open();
  await flush();
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).reconciliation, undefined);
});

test("ten unsettled handoffs never occupy the batch, so a due handoff is still reconciled", async t => {
  const { f, id, failedAt } = await deferredApply(t);
  await f.api.status("parent", id);
  const hung = Array.from({ length: 10 }, (_, i) => {
    const { record } = f.store.create({ ...target, owner: "hung-" + i, workspace: { ...workspace, checkout: "/hung-" + i, changeDir: "/hung-" + i + "/change" } }, request);
    f.store.update(record, row => { row.workflowId = "hung-run-" + i; });
    f.store.reconciliation(record.id, { at: 1, reason: "earlier", nextCheckAt: 1 });
    return record.id;
  });
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: failedAt + 60_000 });
  const history = f.stock.history;
  const hold = gate();
  f.stock.history = async (run, complete) => {
    if (run.startsWith("hung-run-")) await hold.wait;
    return history(run, complete);
  };
  await drain(t, f.api.reconcile());
  assert.equal(f.dispatches.length, 1);
  for (const hungId of hung) assert.match(f.store.get(hungId).reconciliation!.reason, /exceeded 120 seconds/);
  await drain(t, f.api.reconcile());
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
  hold.open();
});

test("an unsettled writer submits nothing, keeps claims and any record, shows the blocker in status, and one pass advances after settlement", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  f.store.reconciliation(id, { at: 1, reason: "earlier", nextCheckAt: 2 });
  f.hooks.thread = worker => worker.startsWith("worker-") ? { status: "running", runtime: { displayStatus: "running" } } : {};
  const held = f.store.get(id);
  await f.api.reconcile();
  assert.deepEqual(f.store.get(id), held);
  assert.equal(f.dispatches.length, 1);
  const shown = await f.api.status("parent", id);
  assert.ok(shown?.settlement || shown?.settling);
  delete f.hooks.thread;
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).reconciliation, undefined);
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
});

test("a two-hour clock jump followed by one pass gives the same outcome as an on-time pass", async t => {
  const onTime = await deferredApply(t);
  await onTime.f.api.status("parent", onTime.id);
  t.mock.timers.setTime(onTime.failedAt + 60_000);
  await onTime.f.api.reconcile();
  const jumped = await deferredApply(t);
  await jumped.f.api.status("parent", jumped.id);
  t.mock.timers.setTime(jumped.failedAt + 2 * 3_600_000);
  await jumped.f.api.reconcile();
  for (const { f, id } of [onTime, jumped]) {
    assert.equal(f.dispatches.length, 2);
    assert.equal(f.store.get(id).recoveryBudget?.used, 1);
    assert.equal(f.store.get(id).recoveryBudget?.slots.length, 1);
    assert.equal(f.store.get(id).submission?.reason, "recovery");
  }
});

// Launch gate: every dispatch re-establishes that the delivery still belongs where it was admitted.
const gateVariants = [
  { label: "an archived parent", set: (f: Awaited<ReturnType<typeof acceptedRevision>>["f"]) => { f.hooks.thread = x => x === "parent" ? { archivedAt: 123 } : {}; }, cause: /archived|owning parent/i },
  { label: "a deleted parent", set: (f: Awaited<ReturnType<typeof acceptedRevision>>["f"]) => { f.hooks.thread = x => x === "parent" ? { deletedAt: 456 } : {}; }, cause: /deleted|owning parent/i },
  { label: "a parent moved to another environment", set: (f: Awaited<ReturnType<typeof acceptedRevision>>["f"]) => { f.hooks.thread = x => x === "parent" ? { environmentId: "elsewhere" } : {}; }, cause: /environment/i, control: true },
  { label: "an environment on another host", set: (f: Awaited<ReturnType<typeof acceptedRevision>>["f"]) => { f.hooks.environment = () => ({ hostId: "other-host" }); }, cause: /host/i },
  { label: "an environment that is not ready", set: (f: Awaited<ReturnType<typeof acceptedRevision>>["f"]) => { f.hooks.environment = () => ({ status: "creating" }); }, cause: /ready/i },
  { label: "an environment with an inactive host", set: (f: Awaited<ReturnType<typeof acceptedRevision>>["f"]) => { f.hooks.environment = () => ({ hostLifecycle: "draining" }); }, cause: /host/i },
];
for (const variant of gateVariants) test(`advance dispatches nothing for ${variant.label} and keeps the reservation with a diagnostic`, async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  variant.set(f);
  await f.api.advance("parent", run.history.run.id).catch(() => {});
  assert.equal(f.dispatches.length, 1);
  const held = f.store.get(id);
  // A moved parent is only a control: the reads before the reservation already refuse it.
  if ("control" in variant) return assert.notEqual(held.submission?.state, "dispatching");
  assert.equal(held.submission?.state, "reserved");
  assert.match(held.submissionDiagnostic ?? "", variant.cause);
});
test("a healthy parent and environment dispatch the advance once", async t => {
  const { f, run } = await acceptedRevision(t);
  completedRun(run);
  await f.api.advance("parent", run.history.run.id);
  assert.equal(f.dispatches.length, 2);
});
const otherHost = () => ({ hostId: "other-host" });
function throwOnce(f: Awaited<ReturnType<typeof acceptedRevision>>["f"]) {
  let calls = 0;
  f.hooks.environment = () => { if (calls++ === 0) throw new Error("environment lookup failed"); return {}; };
}
async function reservedAdvance(t: TestContext) {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const crash = f.injectCrash("before dispatch");
  void f.api.advance("parent", run.history.run.id).catch(() => {});
  await crash.reached;
  crash.restore();
  assert.equal(f.store.get(id).submission?.state, "reserved");
  return { f, id, run };
}

test("a background pass on a moved host dispatches nothing", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  f.hooks.environment = otherHost;
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 1);
  assert.notEqual(f.store.get(id).submission?.state, "dispatching");
});

test("a due deferred recovery on a moved host dispatches nothing, charges no slot and restores the predecessor", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  await f.api.status("parent", id);
  t.mock.timers.setTime(failedAt + 60_000);
  const before = f.store.get(id);
  f.hooks.environment = otherHost;
  const refused = await f.api.advance("parent", runId);
  assert.match(refused.submissionDiagnostic ?? "", /host/i);
  assert.equal(f.dispatches.length, 1);
  const after = f.store.get(id);
  assert.equal(after.workflowId, runId);
  assert.equal(after.recoveryBudget, undefined);
  assert.equal(after.submission?.state, before.submission?.state);
  delete f.hooks.environment;
  await f.api.advance("parent", runId);
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
});

test("an expired reservation completed by plain resume is refused on a moved host and dispatches once when healthy", async t => {
  const { f, id } = await reservedAdvance(t);
  f.expireLease(id);
  for (const env of [otherHost, () => ({ status: "creating" }), () => ({ hostLifecycle: "draining" })]) {
    f.hooks.environment = env;
    await f.reload().resume("parent", id).catch(() => {});
    assert.equal(f.dispatches.length, 1);
    assert.equal(f.store.get(id).submission?.state, "reserved");
    assert.ok(f.store.get(id).submissionDiagnostic);
  }
  delete f.hooks.environment;
  await f.reload().resume("parent", id);
  assert.equal(f.dispatches.length, 2);
});

test("a failed environment lookup keeps an advance reservation, and plain resume then dispatches it once", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  throwOnce(f);
  await f.api.advance("parent", run.history.run.id).catch(() => {});
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).submission?.state, "reserved");
  assert.match(f.store.get(id).submissionDiagnostic ?? "", /environment lookup failed/);
  f.expireLease(id);
  await f.reload().resume("parent", id);
  assert.equal(f.dispatches.length, 2);
  await f.api.advance("parent", run.history.run.id);
  assert.equal(f.dispatches.length, 2);
});

test("a failed environment lookup on a due recovery restores the predecessor, and a later pass dispatches it once", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  await f.api.status("parent", id);
  t.mock.timers.setTime(failedAt + 60_000);
  throwOnce(f);
  const refused = await f.api.advance("parent", runId);
  assert.match(refused.submissionDiagnostic ?? "", /environment lookup failed/);
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).recoveryBudget, undefined);
  assert.equal(f.store.get(id).workflowId, runId);
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
  assert.equal(f.store.get(id).recoveryBudget?.used, 1);
  await f.api.reconcile();
  assert.equal(f.dispatches.length, 2);
});

test("a stop after dispatch still cancels when the environment has since moved", async t => {
  const { f, id } = await startedRun(t);
  const stops: string[] = [];
  f.stock.stop = async (runId: string) => { stops.push(runId); return {}; };
  f.hooks.environment = otherHost;
  await f.api.stop("parent", id);
  assert.deepEqual(stops, [f.store.get(id).workflowId]);
});

// Coordinator scheduling.
async function manyOpen(t: TestContext, count: number) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: clock });
  const f = harness(t);
  const ids = Array.from({ length: count }, (_, i) => {
    const root = "/open-" + i;
    const { record } = f.store.create({ ...target, owner: "owner-" + i,
      workspace: { checkout: root, planningRoot: root, changeDir: root + "/openspec/changes/feature" } }, request);
    f.publish(record.id, "Review");
    f.bindFixture(record.id);
    return record.id;
  });
  const read = new Set<string>();
  const history = f.stock.history;
  f.stock.history = async (run, complete) => { read.add(run); return history(run, complete); };
  return { f, ids, read };
}
test("more than ten open handoffs are all observed within two passes", async t => {
  const { f, read, ids } = await manyOpen(t, 12);
  await f.api.reconcile();
  t.mock.timers.setTime(clock + 60_000);
  await f.api.reconcile();
  assert.equal(new Set(ids.map(id => "stock-" + f.store.get(id).args.attempt).filter(run => read.has(run))).size, 12);
});
test("a handoff whose next check is in the future is not read", async t => {
  const { f, read, ids } = await manyOpen(t, 2);
  f.store.reconciliation(ids[0], { at: clock, reason: "earlier", nextCheckAt: clock + 100_000 });
  await f.api.reconcile();
  assert.ok(!read.has("stock-" + f.store.get(ids[0]).args.attempt));
  assert.ok(read.has("stock-" + f.store.get(ids[1]).args.attempt));
  t.mock.timers.setTime(clock + 100_000);
  await f.api.reconcile();
  assert.ok(read.has("stock-" + f.store.get(ids[0]).args.attempt));
});

test("a delayed failure about an old run leaves no reason on the successor attempt", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  const oldId = run.history.run.id;
  const read = f.stock.history;
  let entered!: () => void;
  const held = new Promise<void>(resolve => { entered = resolve; });
  let fail!: (error: Error) => void;
  let first = true;
  f.stock.history = async (runId, complete) => {
    if (first && runId === oldId) {
      first = false;
      entered();
      await new Promise<never>((_, reject) => { fail = reject; });
    }
    return read(runId, complete);
  };
  const pass = f.api.reconcile();
  await held;
  await f.reload().advance("parent", oldId);
  assert.equal(f.dispatches.length, 2);
  const successor = f.store.get(id).args.attempt;
  fail(new Error("only about old run"));
  await pass;
  assert.equal(f.store.get(id).args.attempt, successor);
  assert.equal(f.store.get(id).reconciliation, undefined);
});
test("the same failure while the attempt is unchanged is recorded", async t => {
  const { f, id, run } = await acceptedRevision(t);
  completedRun(run);
  f.stock.history = async () => { throw new Error("only about this run"); };
  await f.api.reconcile();
  assert.match(f.store.get(id).reconciliation?.reason ?? "", /only about this run/);
});

// Archive date refresh and native process identity.
function archiveReady(t: TestContext) {
  const f = closeFixture(t, "Archive");
  const assessed = {
    id: "first", destination: "/archive/day-1", timeZone: "UTC", checks: ["npm test passed"],
    verified: domainEvidence, change: request.change, workspace: f.r.workspace, baseline: [], expected: [],
    invocation: ["archive", request.change], lastAction: "authorized",
  } as unknown as NonNullable<typeof f.r.assessed>;
  f.h.run.status = f.h.calls.at(-1)!.status = "running";
  f.store.update(f.r, row => { row.assessed = assessed; row.verified = verifiedEvidence; });
  const scope = { handoff: f.r.id, attempt: f.r.args.attempt, phase: "Archive" as const };
  const calls: string[] = [];
  f.hooks.gate = (intent: typeof assessed) => { calls.push("gate:" + intent.destination); return intent.destination === "/archive/day-2"; };
  f.hooks.prepare = () => { calls.push("prepare"); return { ...assessed, id: "second", destination: "/archive/day-2" }; };
  return { ...f, assessed, scope, calls };
}

test("an Archive that wakes up 36 hours later refreshes once and reserves one intent with the new destination", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: clock });
  const { api, store, r, scope, calls } = archiveReady(t);
  t.mock.timers.setTime(clock + 36 * 3_600_000);
  const authorized = await api.phase("child", { ...scope, action: "authorize", pid: 4321 });
  assert.ok(authorized && "invocation" in authorized);
  assert.deepEqual(calls, ["gate:/archive/day-1", "prepare", "gate:/archive/day-2"]);
  const row = store.get(r.id);
  assert.equal(row.intent?.id, "second");
  assert.equal(row.intent?.destination, "/archive/day-2");
  assert.equal(row.assessed?.destination, "/archive/day-2");
  assert.equal(row.nativePid, 4321);
  assert.equal(store.archiveHold(r.hostId, r.workspace.planningRoot)?.handoff, r.id);
  // A recorded intent is never refreshed or retargeted by a later date.
  t.mock.timers.setTime(clock + 72 * 3_600_000);
  calls.length = 0;
  await api.phase("child", { ...scope, action: "observe" });
  await assert.rejects(api.phase("child", { ...scope, action: "archive-info" }), /Recorded intent/);
  await assert.rejects(api.phase("child", { ...scope, action: "authorize", pid: 4322 }), /Recorded intent/);
  assert.deepEqual(calls, []);
  assert.equal(store.get(r.id).intent?.destination, "/archive/day-2");
});

for (const [name, change] of [
  ["verified snapshot", { verified: { ...domainEvidence, full: "other" } }],
  ["plan digest", { verified: { ...domainEvidence, plan: "other" } }],
  ["main-spec digest", { verified: { ...domainEvidence, mainSpecs: "other" } }],
  ["planning root", { workspace: { ...workspace, planningRoot: "/elsewhere" } }],
  ["checks", { checks: ["different"] }],
  ["time zone", { timeZone: "Pacific/Kiritimati" }],
  ["expected result", { expected: [{ path: "x", content: "y", mode: 420 }] }],
] as const)
  test("a refreshed assessment with a different " + name + " refuses with no intent", async t => {
    const { api, store, r, scope, calls, assessed, hooks } = archiveReady(t);
    hooks.prepare = () => { calls.push("prepare"); return { ...assessed, ...change, id: "second", destination: "/archive/day-2" }; };
    await assert.rejects(api.phase("child", { ...scope, action: "authorize", pid: 4321 }), /Archive assessment changed/);
    assert.deepEqual(calls, ["gate:/archive/day-1", "prepare"]);
    assert.equal(store.get(r.id).intent, undefined);
    assert.equal(store.get(r.id).assessed?.id, "first");
    assert.equal(store.archiveHold(r.hostId, r.workspace.planningRoot), undefined);
  });

// Settle the stock run, so status reaches the process check for the recorded native Archive.
function settleArchive(f: ReturnType<typeof archiveReady>) {
  const failure = { kind: "blocked", checks: [], findings: [], evidence: "Archive helper exit code 37" };
  const call = f.h.calls.at(-1)!;
  call.result = f.h.run.result = failure;
  call.status = f.h.run.status = "succeeded";
}

test("authorize records the native process identity before the reservation commits and checks it later", async t => {
  const f = archiveReady(t);
  const { api, store, r, scope, hooks } = f;
  const recorded = { started: "Mon Dec 17 10:00:00 2026", boot: "boot-1" };
  let current = recorded;
  hooks.gate = () => true;
  hooks.processIdentity = (pid: number) => {
    assert.equal(pid, 4321);
    assert.equal(store.get(r.id).intent, undefined, "the intent is not yet reserved");
    return recorded;
  };
  await api.phase("child", { ...scope, action: "authorize", pid: 4321 });
  assert.deepEqual(store.get(r.id).nativeProcess, recorded);
  settleArchive(f);
  const probes: unknown[] = [];
  // The host reports an ID live unless the recorded identity no longer matches it.
  hooks.processes = (input: ({ pid: number; started?: string; boot?: string } | number)[]) => {
    probes.push(input);
    return input.flatMap(p => typeof p === "number" ? [p]
      : p.started === current.started && p.boot === current.boot ? [p.pid] : []);
  };
  hooks.detached = () => [];
  const hold = () => store.archiveHold(r.hostId, r.workspace.planningRoot)?.handoff;
  const held = await api.status(r.owner, r.id);
  assert.deepEqual(probes.at(-1), [{ pid: 4321, ...recorded }]);
  assert.equal(held?.checkoutReleased, false);
  assert.equal(hold(), r.id);
  assert.match(held?.settlement ?? "", /Earlier process requires settlement.*4321/);
  current = { started: "Tue Dec 18 09:00:00 2026", boot: "boot-1" };
  const reused = await api.status(r.owner, r.id);
  assert.deepEqual(probes.at(-1), [{ pid: 4321, ...recorded }]);
  assert.doesNotMatch(reused?.settlement ?? "", /Earlier process requires settlement/);
});

test("a record without a native process identity keeps the plain liveness probe", async t => {
  const f = archiveReady(t);
  const { api, store, r, scope, hooks } = f;
  hooks.gate = () => true;
  hooks.processIdentity = () => { throw Error("ps unavailable"); };
  await assert.rejects(api.phase("child", { ...scope, action: "authorize", pid: 4321 }), /ps unavailable/);
  assert.equal(store.get(r.id).intent, undefined);
  hooks.processIdentity = () => ({});
  await api.phase("child", { ...scope, action: "authorize", pid: 4321 });
  assert.equal(store.get(r.id).nativeProcess, undefined);
  settleArchive(f);
  const probes: unknown[] = [];
  hooks.processes = (input: unknown) => { probes.push(input); return [4321]; };
  hooks.detached = () => [];
  const held = await api.status(r.owner, r.id);
  assert.deepEqual(probes.at(-1), [4321]);
  assert.match(held?.settlement ?? "", /Earlier process requires settlement.*4321/);
});

// Owner inspection after the archive run's history expired.
function expiredArchive(t: TestContext) {
  const f = closeFixture(t, "Archive");
  const intent = { id: "intent", destination: "/archive/feature" } as NonNullable<typeof f.r.intent>;
  f.store.reserve(f.r, intent, 4321, f.store.rootGeneration(f.r));
  expire(f.stock, [f.h.run.id]);
  const held = () => f.db.prepare("SELECT handoff FROM workflow_archive_holds").pluck().get();
  const observed: unknown[] = [];
  f.hooks.observe = () => { observed.push(1); return archiveOutcome(f.store.get(f.r.id), "success"); };
  const gates: unknown[] = [];
  f.hooks.gate = () => { gates.push(1); return false; };
  return { ...f, intent, held, observed, gates };
}

test("owner status confirms and releases both holds after the archive run's history expired", async t => {
  const { api, store, r, held, observed, dispatches, gates } = expiredArchive(t);
  const report = await api.status(r.owner, r.id, undefined, true);
  assert.equal(observed.length, 1);
  assert.equal(store.get(r.id).closed, true);
  assert.equal(held(), undefined);
  assert.equal(report?.outcome?.kind, "success");
  assert.equal(dispatches.length, 0);
  assert.equal(gates.length, 0);
});

test("after expiry a stable inspection closes only by exact resolve and a changed observation is rejected", async t => {
  const { api, store, r, intent, hooks, held, dispatches, gates } = expiredArchive(t);
  const inspection = archiveOutcome(r, "inspection");
  hooks.observe = () => inspection;
  await api.status(r.owner, r.id, undefined, true);
  assert.equal(store.get(r.id).closed, undefined);
  assert.equal(held(), r.id);
  hooks.observe = () => ({ ...inspection, observation: "changed" });
  await assert.rejects(api.resolve(r.owner, r.id, intent.id, inspection.observation), /changed since inspection/);
  assert.equal(held(), r.id);
  hooks.observe = () => inspection;
  await api.resolve(r.owner, r.id, intent.id, inspection.observation);
  assert.equal(store.get(r.id).closed, true);
  assert.equal(held(), undefined);
  assert.equal(dispatches.length, 0);
  assert.equal(gates.length, 0);
});

for (const blocker of ["worker", "process"] as const) {
  test("after expiry a live " + blocker + " keeps both holds with a specific blocker", async t => {
    const { api, store, r, h, hooks, held, observed, gates } = expiredArchive(t);
    if (blocker === "worker") hooks.listed = id => id === "child" ? { activity: { activeWorkflowCount: 0, activeBackgroundAgentCount: 1, activeBackgroundCommandCount: 0 } } : {};
    else hooks.processes = () => [4321];
    const before = store.get(r.id);
    const report = await api.status(r.owner, r.id, undefined, true);
    assert.match(report?.settlement ?? "", new RegExp("archive run " + h.run.id + " expired from Workflows; history-free proof failed"));
    assert.deepEqual(store.get(r.id), before);
    assert.equal(held(), r.id);
    assert.equal(observed.length, 0);
    assert.equal(gates.length, 0);
  });
}

test("a transport timeout and conflicting run identity take no fallback and leave both holds", async t => {
  const { api, store, r, h, stock, held, observed, gates } = expiredArchive(t);
  const expired = stock.history;
  stock.history = async () => { throw Error("request timed out"); };
  assert.doesNotMatch((await api.status(r.owner, r.id, undefined, true))?.settlement ?? "", /expired from Workflows/);
  stock.history = expired;
  const read = stock.history;
  stock.history = async () => { const bad = structuredClone(h); bad.run.originThreadId = "conflicting"; return bad; };
  assert.match((await api.status(r.owner, r.id, undefined, true))?.settlement ?? "", /does not match bound attempt/);
  stock.history = read;
  assert.equal(observed.length, 0);
  assert.equal(gates.length, 0);
  assert.equal(store.get(r.id).closed, undefined);
  assert.equal(held(), r.id);
});

test("advance and reconcile never take the expired-history fallback", async t => {
  const { api, store, r, h, held, observed, dispatches, gates } = expiredArchive(t);
  await api.advance(r.owner, h.run.id).catch(() => undefined);
  await api.reconcile().catch(() => undefined);
  assert.equal(observed.length, 0);
  assert.equal(gates.length, 0);
  assert.equal(store.get(r.id).closed, undefined);
  assert.equal(store.get(r.id).outcome, undefined);
  assert.equal(held(), r.id);
  assert.equal(dispatches.length, 0);
});

const expiredBlocker = (id: string) => new RegExp("Unknown workflow run " + id);

// The completion read succeeds, then the run expires before advance reaches its status fallback.
test("advance after a mid-pass expiry keeps both holds", async t => {
  const f = closeFixture(t, "Archive");
  const { api, store, r, h, stock, hooks, dispatches } = f;
  store.reserve(r, { id: "intent", destination: "/archive/feature" } as NonNullable<typeof r.intent>, 4321, store.rootGeneration(r));
  const read = stock.history;
  let reads = 0;
  stock.history = async (id, complete) => {
    if (id === h.run.id && reads++ > 0) throw unknownRun(id);
    return read(id, complete);
  };
  const observed: unknown[] = [];
  hooks.observe = () => { observed.push(1); return archiveOutcome(store.get(r.id), "success"); };
  const gates: unknown[] = [];
  hooks.gate = () => { gates.push(1); return false; };
  const report = await api.advance(r.owner, h.run.id).catch(() => undefined);
  assert.ok(reads > 1, "advance reached a later history read");
  if (report) assert.match(JSON.stringify(report), expiredBlocker(h.run.id));
  assert.equal(observed.length, 0);
  assert.equal(gates.length, 0);
  assert.equal(store.get(r.id).closed, undefined);
  assert.equal(f.db.prepare("SELECT handoff FROM workflow_archive_holds").pluck().get(), r.id);
  assert.equal(dispatches.length, 0);
});


test("only a status that names the handoff takes the expired-history fallback", async t => {
  const { api, store, r, h, held, observed, dispatches, gates } = expiredArchive(t);
  const before = store.get(r.id);
  const paths = {
    untargeted: () => api.status(r.owner),
    unflagged: () => api.status(r.owner, r.id),
    flaggedWithoutId: () => api.status(r.owner, undefined, undefined, true),
    replay: () => api.start(r.owner, request),
    resume: () => api.resume(r.owner, r.id),
    advance: () => api.advance(r.owner, h.run.id),
    reconcile: () => api.reconcile(),
  };
  for (const [name, run] of Object.entries(paths)) {
    const report = await Promise.resolve(run()).catch(() => undefined);
    if (name === "untargeted" || name === "unflagged" || name === "resume")
      assert.match(JSON.stringify(report), expiredBlocker(h.run.id), name);
    assert.equal(observed.length, 0, name);
    assert.equal(gates.length, 0, name);
    assert.equal(store.get(r.id).closed, undefined, name);
    assert.equal(held(), r.id, name);
  }
  const { reconciliation, ...after } = store.get(r.id);
  const { reconciliation: _, ...rest } = before;
  assert.deepEqual(after, rest);
  assert.equal(dispatches.length, 0);
});

test("an owner-stopped handoff never takes the fallback in the background pass", async t => {
  const { api, store, r, held, observed } = expiredArchive(t);
  store.update(store.get(r.id), v => { v.ownerStopped = true; });
  await api.reconcile().catch(() => undefined);
  assert.equal(observed.length, 0);
  assert.equal(store.get(r.id).closed, undefined);
  assert.equal(held(), r.id);
});

// Resolve rechecks settlement and the owner after its re-observation, before it records anything.
for (const change of ["owner deleted", "worker live", "process live"] as const) {
  test("resolve keeps both holds when the " + change + " after the re-observation", async t => {
    const { api, store, r, intent, hooks, held } = expiredArchive(t);
    const inspection = archiveOutcome(r, "inspection");
    hooks.observe = () => inspection;
    await api.status(r.owner, r.id, undefined, true);
    hooks.observe = () => {
      if (change === "owner deleted") deleteOwner(hooks);
      else if (change === "worker live")
        hooks.listed = id => id === "child" ? { activity: { activeWorkflowCount: 0, activeBackgroundAgentCount: 1, activeBackgroundCommandCount: 0 } } : {};
      else hooks.processes = () => [4321];
      return inspection;
    };
    const before = store.get(r.id);
    await assert.rejects(api.resolve(r.owner, r.id, intent.id, inspection.observation));
    assert.deepEqual(store.get(r.id), before);
    assert.equal(store.get(r.id).decision, undefined);
    assert.equal(held(), r.id);
  });
}

test("advance never takes the fallback when only a resume-chain predecessor expired", async t => {
  const f = closeFixture(t, "Archive");
  const { api, store, r, h, stock, hooks, dispatches } = f;
  store.reserve(r, { id: "intent", destination: "/archive/feature" } as NonNullable<typeof r.intent>, 4321, store.rootGeneration(r));
  h.run.resumedFromRunId = "prior";
  f.db.prepare("UPDATE workflow_handoffs SET body=json_set(body,'$.predecessor',?) WHERE id=?").run("prior", r.id);
  expire(stock, ["prior"]);
  const held = () => f.db.prepare("SELECT handoff FROM workflow_archive_holds").pluck().get();
  const observed: unknown[] = [];
  hooks.observe = () => { observed.push(1); return archiveOutcome(store.get(r.id), "success"); };
  const gates: unknown[] = [];
  hooks.gate = () => { gates.push(1); return false; };
  await api.advance(r.owner, h.run.id).catch(() => undefined);
  assert.equal(observed.length, 0);
  assert.equal(gates.length, 0);
  assert.equal(store.get(r.id).closed, undefined);
  assert.equal(held(), r.id);
  assert.equal(dispatches.length, 0);
});

test("a deleted owner keeps the archive hold and another start gets the specific refusal", async t => {
  const { api, store, r, hooks, held } = expiredArchive(t);
  deleteOwner(hooks);
  const before = store.get(r.id);
  await assert.rejects(startOther(api), (error: Error) => {
    assert.match(error.message, new RegExp(r.id));
    assert.match(error.message, /archive hold.*protected|protected archive hold/);
    assert.match(error.message, /no other parent inherits resolution authority/);
    assert.doesNotMatch(error.message, /bb openspec-loop status/);
    return true;
  });
  assert.deepEqual(store.get(r.id), before);
  assert.equal(held(), r.id);
});

// Admission beside a quarantined handoff of the same parent.
const disjoint = (name: string) => ({ checkout: "/" + name, planningRoot: "/" + name,
  changeDir: "/" + name + "/openspec/changes/" + name });
function quarantinedFixture(t: TestContext) {
  const f = closeFixture(t, "Apply");
  f.store.quarantine(f.r.id, v => { v.quarantine = quarantineRecord; });
  f.hooks.preflight = (input: { change?: string }) => disjoint(input.change ?? "other");
  return f;
}
const openCount = (f: { store: { open(): { owner: string }[] } }) => f.store.open().filter(r => r.owner === "parent").length;

test("a parent starts and prepares one unrelated change in a disjoint worktree beside its quarantined handoff", async t => {
  const f = quarantinedFixture(t);
  const prepared: any = await f.api.prepare("parent", { change: "prep" }, "brief");
  assert.equal(prepared.preparation, true);
  await assert.rejects(f.api.start("parent", { change: "other" }), /claimed by/);
  await f.api.release("parent", prepared.id);
  const started = (await f.api.start("parent", { change: "other" }))!;
  assert.notEqual(started.handoff, f.r.id);
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(f.r.id).quarantine?.reason, "ambiguous-dispatch");
  await assert.rejects(f.api.start("parent", { change: "third" }), /claimed by/);
  await assert.rejects(f.api.prepare("parent", { change: "third" }, "brief"), /claimed by/);
  assert.equal(openCount(f), 2);
});

test("admission beside a quarantine is refused for the same, nested or shared paths and missing identity", async t => {
  const f = quarantinedFixture(t);
  const cases: { [name: string]: object } = {
    "same checkout": { ...disjoint("a"), checkout: "/fixture" },
    "symlink alias resolved to the same checkout": { ...disjoint("a"), checkout: "/fixture/" },
    "nested change directory": { ...disjoint("a"), changeDir: "/fixture/openspec/changes/feature/sub" },
    "shared change directory": { ...disjoint("a"), changeDir: workspace.changeDir },
    "shared planning root": { ...disjoint("a"), planningRoot: "/fixture" },
    "nested planning root": { ...disjoint("a"), planningRoot: "/fixture/sub" },
    "ancestor checkout": { ...disjoint("a"), checkout: "/" },
    "child directory whose name starts with two dots (checkout)":
      { checkout: "/fixture/..linked", planningRoot: "/store-b", changeDir: "/store-b/openspec/changes/a" },
    "child directory whose name starts with two dots (planning root)":
      { checkout: "/work-b", planningRoot: "/fixture/..linked", changeDir: "/fixture/..linked/openspec/changes/a" },
    "blank checkout": { ...disjoint("a"), checkout: " " },
    "blank planning root": { ...disjoint("a"), planningRoot: " " },
    "relative change directory": { ...disjoint("a"), changeDir: "openspec/changes/a" },
    "unnormalized checkout": { ...disjoint("a"), checkout: "/a/../a" },
  };
  for (const [name, ws] of Object.entries(cases)) {
    f.hooks.preflight = () => ws;
    await assert.rejects(f.api.start("parent", { change: "other" }), /claimed by .*quarantined/s, name);
    await assert.rejects(f.api.prepare("parent", { change: "other" }, "brief"), /claimed by .*quarantined/s, name);
  }
  f.hooks.intake = () => ({ error: "workspace identity unreadable", keys: {} });
  await assert.rejects(f.api.start("parent", { change: "other" }), /identity unreadable/);
  await assert.rejects(f.api.prepare("parent", { change: "other" }, "brief"), /identity unreadable|claimed by/);
  assert.equal(openCount(f), 1);
  assert.equal(f.dispatches.length, 0);
});

test("an exact promoted prepare replay beside a quarantine returns it and leaves an unrelated preparation unchanged", async t => {
  const f = harness(t);
  const first = await prepared(f);
  const started = (await f.api.start("parent", request))!;
  assert.equal(started.handoff, first.id);
  f.store.quarantine(first.id, v => { v.quarantine = quarantineRecord; });
  f.hooks.preflight = (input: { change?: string }) => disjoint(input.change ?? "other");
  const other: any = await f.api.prepare("parent", { change: "other" }, "another agreed brief for the unrelated change");
  const before = JSON.stringify(f.store.preparation(other.id));
  const replay: any = await f.api.prepare("parent", request, agreedBrief);
  assert.equal(replay.handoff, first.id);
  assert.equal(JSON.stringify(f.store.preparation(other.id)), before);
  assert.equal(f.store.activePreparation("parent")?.id, other.id);
  await assert.rejects(f.api.prepare("parent", { change: "other" }, "a mismatched brief"), /different brief/);
  assert.equal(JSON.stringify(f.store.preparation(other.id)), before);
});

test("an exact replay beside a quarantine returns the quarantined handoff", async t => {
  const f = quarantinedFixture(t);
  f.hooks.preflight = () => workspace;
  const replay = await f.api.start("parent", { change: "feature" });
  assert.equal(replay?.handoff, f.r.id);
  assert.equal(openCount(f), 1);
  assert.equal(f.dispatches.length, 0);
  await assert.rejects(f.api.prepare("parent", { change: "feature" }, "brief"), /claimed by/);
});

test("two simultaneous unrelated starts beside a quarantine admit exactly one", async t => {
  const f = quarantinedFixture(t);
  const settled = await Promise.allSettled([f.api.start("parent", { change: "one" }), f.api.start("parent", { change: "two" })]);
  assert.deepEqual(settled.map(s => s.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(openCount(f), 2);
});

test("owner status lists every open record without rechecking, beside a quarantine and a preparation too", async t => {
  const f = quarantinedFixture(t);
  const composed = async (id?: string) => f.api.preparationStatus("parent", id) ?? await f.api.status("parent", id);
  const single = await composed();
  assert.equal((single as unknown as { handoff?: string }).handoff, f.r.id);
  const prepared: any = await f.api.prepare("parent", { change: "prep" }, "brief");
  const alone = f.api.preparationStatus("parent", prepared.id);
  assert.equal(alone?.preparation, true);
  const reads = f.reads.length, stockReads: unknown[] = [];
  const history = f.stock.history;
  f.stock.history = async (...args: [string, boolean?]) => { stockReads.push(args); return history(...args); };
  const list = await composed() as unknown as { records: { handoff: string; change: string; state: string; quarantine?: unknown; preparation: boolean }[] };
  assert.deepEqual(list.records.map(r => [r.handoff, r.change, r.state, r.preparation]).sort(),
    [[f.r.id, "feature", "quarantined", false], [prepared.id, "prep", "preparing", true]].sort());
  assert.ok(list.records.find(r => r.handoff === f.r.id)?.quarantine);
  assert.deepEqual([stockReads.length, f.reads.length - reads, f.dispatches.length], [0, 0, 0]);
  const targeted = await composed(f.r.id) as unknown as { handoff: string };
  assert.equal(targeted.handoff, f.r.id);
  await f.api.release("parent", prepared.id);
  const started = (await f.api.start("parent", { change: "other" }))!;
  const two = await composed() as unknown as { records: { handoff: string }[] };
  assert.deepEqual(two.records.map(r => r.handoff).sort(), [f.r.id, started.handoff].sort());
});

test("a failed advance quarantines nothing when it cannot name the record exactly", async t => {
  const f = quarantinedFixture(t);
  const started = (await f.api.start("parent", { change: "other" }))!;
  const make = (id: string) => f.store.submission(f.store.get(id), v => { v.submission!.state = "dispatching"; v.submission!.leaseUntil = 0; });
  // Another open record, an unbound one with an expired dispatch, is not named by an unknown run.
  f.store.update(f.store.get(started.handoff), v => { delete v.workflowId; });
  make(started.handoff);
  const other = f.store.get(f.r.id);
  f.store.update(other, v => { delete v.quarantine; delete v.workflowId; });
  make(f.r.id);
  await assert.rejects(f.api.advance("parent", "unknown-run"));
  assert.equal(f.store.get(started.handoff).quarantine, undefined);
  assert.equal(f.store.get(f.r.id).quarantine, undefined);
});

test("resume of a restored quarantined handoff is refused while the parent has other active work", async t => {
  const f = quarantinedFixture(t);
  f.store.quarantine(f.r.id, v => { v.quarantine = { ...quarantineRecord, restored: { at: 2, evidence: "exact completion notice" } }; });
  const prepared: any = await f.api.prepare("parent", { change: "prep" }, "brief");
  await assert.rejects(f.api.resume("parent", f.r.id), new RegExp("active preparation " + prepared.id));
  assert.ok(f.store.get(f.r.id).quarantine);
  await f.api.release("parent", prepared.id);
  const started = (await f.api.start("parent", { change: "other" }))!;
  await assert.rejects(f.api.resume("parent", f.r.id), new RegExp("active delivery " + started.handoff));
  assert.ok(f.store.get(f.r.id).quarantine);
  f.store.update(f.store.get(started.handoff), v => { v.closed = true; });
  const launches = f.dispatches.length;
  await f.api.resume("parent", f.r.id);
  assert.equal(f.store.get(f.r.id).quarantine, undefined);
  assert.equal(f.dispatches.length, launches + 1);
});

// Full runs: Loop keeps each verdict once and stock relays only an authenticated receipt.
async function receiptRun(t: TestContext) {
  const f = harness(t);
  f.hooks.prepare = () => ({ id: "prepared", destination: "archive", verified: domainEvidence });
  const id = (await f.api.start("parent", request))!.handoff;
  return { f, id, run: await phaseRun(f, id) };
}
const longVerdict = {
  ...finding,
  evidence: "Long repair evidence. ".repeat(400).trim(),
  checks: Array.from({ length: 40 }, (_, index) => "check " + index + " " + "output ".repeat(50)),
  findings: Array.from({ length: 12 }, (_, index) => ({ ...issue, location: "feature.ts:" + index })),
};
// A handoff without its begin-refusal diagnostic, which carries no authority.
const omitRefusal = <T extends object>(r: T) => { const { beginRefusal: _, ...rest } = r as T & { beginRefusal?: unknown }; return rest; };
const receiptKeys = (result: unknown) => Object.keys(result as object).sort();
// The route a Loop receipt carries: kind plus retry (t), revise (r) and stop (s) flags.
const receiptRoute = (result: unknown) => {
  const m = /^loop-rc-v2:(done|clean|findings|blocked):([trs]*):[0-9a-f]{64}$/.exec((result as { receipt: string }).receipt)!;
  return { kind: m[1], retryable: m[2].includes("t"), reroute: m[2].includes("r"), stop: m[2].includes("s") };
};
// A refused clearance leaves the rejected call running; drop it so the test can open the legitimate one.
async function refused(run: Awaited<ReturnType<typeof phaseRun>>, stage: TestStage, pattern: RegExp, label?: string) {
  await assert.rejects(run.open(stage), pattern, label);
  run.history.calls.pop();
}

test("a full run relays receipts from its run shape and saves no transport field", async t => {
  const { f, id } = await receiptRun(t);
  assert.equal("resultTransport" in f.store.get(id).args, false);
  assert.equal("resultTransport" in f.dispatches[0], false);
});

test("Repair receives each long verdict once through Loop and stock relays only the bound receipt", async t => {
  const { f, id, run } = await receiptRun(t);
  const stages: TestStage[] = [];
  const outcome = await run.execute((stage, prompt, cleared) => {
    stages.push(stage);
    assertNoDuplicatedContext(prompt);
    assert.doesNotMatch(prompt, /Long repair evidence|Empty input failed/);
    if (stage === "Apply" && stages.filter(s => s === "Apply").length === 2) {
      assert.equal(JSON.stringify(cleared).split(JSON.stringify(longVerdict.evidence)).length - 1, 1);
      assert.ok("clearance" in cleared);
      const verifyCall = run.history.calls.at(-2)!;
      assert.equal(cleared.evidence.Verify, verifyCall.id);
      assert.deepEqual(cleared.rechecks?.Verify, { verdict: verifyCall.id, repairs: [] });
      const original = cleared.accepted.find(entry => entry.call === cleared.rechecks?.Verify?.verdict);
      assert.deepEqual(original, {
        phase: "Verify", attempt: f.store.get(id).args.attempt, call: verifyCall.id, fingerprint: domainEvidence.full,
        result: longVerdict, match: { meaning: true, full: true },
      });
    }
    if (stage === "Verify" && stages.filter(s => s === "Verify").length === 1) return longVerdict;
    return proceed(stage);
  });
  assert.deepEqual(stages, ["Review", "Apply", "Verify", "Apply", "Verify", "Archive"]);
  assert.equal(outcome.kind, "blocked");
  for (const call of run.history.calls.filter(c => c.phase !== "Archive")) {
    const result = call.result as { receipt: string };
    assert.match(result.receipt, /^loop-rc-v2:(done|clean|findings|blocked):[trs]*:[0-9a-f]{64}$/);
    assert.deepEqual(receiptKeys(result), ["receipt"]);
    assert.ok(JSON.stringify(result).length < 200);
  }
  assert.equal(receiptRoute(run.history.calls[2].result).kind, "findings");
  assert.deepEqual((f.store.get(id).acceptances ?? []).find(a => a.phase === "Verify")?.result,
    longVerdict);
});

test("receipt clearance refuses a missing, altered, extra, replayed, substituted or full-verdict predecessor", async t => {
  for (const [label, tamper] of [
    ["missing", () => ({ kind: "clean" })],
    ["empty", () => ({})],
    ["null", () => null],
    ["altered digest", (r: { receipt: string }) => ({ ...r, receipt: r.receipt.slice(0, -1) + (r.receipt.endsWith("0") ? "1" : "0") })],
    ["altered kind", (r: { receipt: string }) => ({ receipt: r.receipt.replace(":clean:", ":findings:") })],
    ["altered route", (r: { receipt: string }) => ({ receipt: r.receipt.replace(":clean:", ":clean:s") })],
    ["extra field", (r: { receipt: string }) => ({ ...r, retryable: true })],
    ["extra kind", (r: { receipt: string }) => ({ ...r, kind: "clean" })],
    ["extra stop", (r: { receipt: string }) => ({ ...r, stop: true })],
    ["full verdict", () => clean],
    ["unrecorded", () => ({ receipt: "unrecorded" })],
    ["extra reason", () => ({ receipt: "unrecorded", reason: "anything" })],
    ["replayed from another call", () => ({ receipt: "loop-rc-v2:clean::" + "0".repeat(64) })],
  ] as const) {
    const { run } = await receiptRun(t);
    const review = await run.begin("Review");
    const accepted = await review(clean) as { receipt: string };
    const call = run.history.calls[0];
    call.result = tamper(accepted);
    await refused(run, "Apply", /differs from the independently recorded phase evidence at (receipt|result)/, label);
    call.result = accepted;
    await run.open("Apply");
  }
});

test("a stock result equal to Loop's saved verdict, not its receipt, refuses successor clearance and holds the handoff", async t => {
  const { f, id, run } = await receiptRun(t);
  const review = await run.begin("Review");
  const issued = await review(clean);
  const saved = f.store.get(id).latest!.result;
  assert.match((issued as { receipt: string }).receipt, /^loop-rc-v2:/);
  const call = run.history.calls[0];
  const before = f.store.get(id);
  // The copy is identical to the record and still refused.
  call.result = saved;
  await refused(run, "Apply", /differs from the independently recorded phase evidence at receipt/);
  // Loop records the refusal at its source; nothing else about the handoff changes and the record grants nothing.
  const after = f.store.get(id);
  assert.match(after.beginRefusal!.error, /differs from the independently recorded phase evidence at receipt/);
  assert.equal(after.beginRefusal!.phase, "Apply");
  assert.deepEqual(omitRefusal(after), before);
  assert.deepEqual(after.clearance, before.clearance);
  assert.equal((await f.api.status("parent", id))!.beginRefusal?.error, after.beginRefusal!.error);
  assert.equal(f.store.get(id).applied, undefined);
  call.result = issued;
  await run.open("Apply");
});

test("a same-phase checker call cannot use a correction after a forged receipt", async t => {
  const { run } = await receiptRun(t);
  const review = await run.begin("Review");
  const accepted = await review(finding) as { receipt: string; kind: string };
  run.history.calls[0].result = { receipt: "loop-rc-v2:findings::" + "f".repeat(64) };
  await refused(run, "Review", /differs from the independently recorded phase evidence at receipt/);
  run.history.calls[0].result = finding;
  await refused(run, "Review", /differs from the independently recorded phase evidence at receipt/);
});

test("a receipt carries the typed retry and revision routing and a forged retry grants nothing", async t => {
  const { f, id, run } = await receiptRun(t);
  await (await run.begin("Review"))(clean);
  await (await run.begin("Apply"))(done);
  const verify = await run.begin("Verify");
  const first = await verify({ ...blocked, retryable: true }) as { receipt: string };
  assert.deepEqual(receiptRoute(first).retryable, true);
  assert.equal(receiptRoute(first).kind, "blocked");
  const plain = f.store.get(id);
  // A retry flag Loop did not record is a mismatch, not a retry.
  run.history.calls[2].result = { receipt: first.receipt.replace(":t:", "::") };
  await refused(run, "Verify", /differs from the independently recorded phase evidence/);
  run.history.calls[2].result = first;
  const retried = await run.begin("Verify");
  const second = await retried(clean) as { receipt: string };
  assert.deepEqual(receiptKeys(second), ["receipt"]);
  assert.ok(plain.latest);
  // Typed reroute for an automatic revision.
  const other = await receiptRun(t);
  await (await other.run.begin("Review"))(clean);
  const apply = await other.run.begin("Apply");
  const rerouted = receiptRoute(await apply(blocked, planRevision));
  assert.deepEqual(rerouted.reroute, true);
  assert.equal(rerouted.kind, "blocked");
});

test("a refused begin is recorded only for the live worker of the current call and the next clearance clears it", async t => {
  const { f, id, run } = await receiptRun(t);
  await (await run.begin("Review"))(clean);
  const attempt = f.store.get(id).args.attempt;
  const before = structuredClone(f.store.get(id));
  // A thread stock does not attribute to a live call cannot mutate the handoff.
  await assert.rejects(f.api.phase("thr_fixture_stranger", { handoff: id, attempt, phase: "Apply", action: "begin", roots: [workspace.checkout] }));
  assert.deepEqual(f.store.get(id), before);
  const review = run.history.calls[0];
  const issued = review.result;
  review.result = { receipt: "unrecorded" };
  await refused(run, "Apply", /differs from the independently recorded phase evidence/);
  const recorded = f.store.get(id).beginRefusal!;
  assert.equal(recorded.phase, "Apply");
  assert.match(recorded.error, /differs from the independently recorded phase evidence at receipt/);
  review.result = issued;
  await run.open("Apply");
  assert.equal(f.store.get(id).beginRefusal, undefined);
});

test("a prompt carries no owner answer or revision text and keeps the revisit instruction", async () => {
  const answer = { id: "answer-1", question: "Q?", evidence: "E", consequence: "C", kind: "routine" as const, planRevision: false, answer: "Distinct owner answer text" };
  const revision = { id: "revision-1", finding: { question: "Distinct revision question", evidence: "Distinct revision evidence", consequence: "Distinct revision consequence" } };
  const { calls } = await trace("review", [clean, done, clean, { kind: "blocked", findings: [], checks: [], evidence: "x" } as never],
    undefined, { answers: [answer], decision: answer, revision, revisionId: revision.id });
  for (const { prompt } of calls) assert.doesNotMatch(prompt, /Distinct (owner answer|revision)/);
  assert.match(calls.find(call => call.stage === "Apply")!.prompt, /Revisit affected completed tasks/);
});

test("a refused clearance reports unrecorded and no successor is cleared", async t => {
  const { run } = await receiptRun(t);
  const review = await run.begin("Review");
  await review(clean);
  const { call } = await run.open("Apply");
  call.result = { receipt: "unrecorded" };
  call.status = "succeeded";
  await refused(run, "Verify", /differs from the independently recorded phase evidence/);
});

test("the packaged script routes a receipt run on typed fields and stops on an unrecorded result", async () => {
  const receipt = (kind: string, extra: { retryable?: boolean; reroute?: string; stop?: boolean } = {}) =>
    ({ receipt: "loop-rc-v2:" + kind + ":" + (extra.retryable ? "t" : "") + (extra.reroute ? "r" : "") + (extra.stop ? "s" : "") + ":" + "a".repeat(64) });
  const run = async (results: object[]) => {
    const calls: string[] = [];
    const execute = Object.getPrototypeOf(async () => {}).constructor("args", "agent", "phase",
      workflowSource.slice(workflowSource.indexOf("const text =")));
    const outcome = await execute({ entry: "review", change: "feature", workspace, skills: {}, coordinatorVersion: 1,
      phaseModels: scriptedPhaseModels },
    (prompt: string, options: { phase: string; schema: { required: string[] } }) => {
      calls.push(options.phase);
      assert.deepEqual(options.schema.required, options.phase === "Archive" ? ["kind", "findings", "checks", "evidence"] : ["receipt"]);
      return results.shift();
    }, () => {});
    return { calls, outcome };
  };
  assert.deepEqual((await run([receipt("clean"), receipt("done"), receipt("clean"), { kind: "blocked", findings: [], checks: [], evidence: "x" }])).calls,
    ["Review", "Apply", "Verify", "Archive"]);
  const stopped = await run([receipt("findings", { stop: true })]);
  assert.deepEqual(stopped.calls, ["Review"]);
  assert.equal(stopped.outcome.kind, "blocked");
  const unrecorded = await run([{ receipt: "unrecorded" }]);
  assert.deepEqual(unrecorded.calls, ["Review"]);
  assert.equal(unrecorded.outcome.kind, "blocked");
  const retried = await run([receipt("clean"), receipt("blocked", { retryable: true }), receipt("done"), receipt("clean"), { kind: "blocked", findings: [], checks: [], evidence: "x" }]);
  assert.deepEqual(retried.calls, ["Review", "Apply", "Apply", "Verify", "Archive"]);
  const archive = { kind: "blocked", findings: [], checks: [], evidence: "x" };
  const rerouted = await run([receipt("clean"), receipt("blocked", { reroute: "revise" }), receipt("done"), receipt("clean"),
    receipt("done"), receipt("clean"), archive]);
  assert.deepEqual(rerouted.calls, ["Review", "Apply", "Revise", "Review", "Apply", "Verify", "Archive"]);
  const reviseBlocked = await run([receipt("clean"), receipt("blocked", { reroute: "revise" }), receipt("blocked")]);
  assert.deepEqual(reviseBlocked.calls, ["Review", "Apply", "Revise"]);
  assert.equal(reviseBlocked.outcome.kind, "blocked");
  // Loop's receipt past its revision limit carries no reroute, so the run stops at Apply.
  const limited = await run([receipt("clean"), receipt("blocked")]);
  assert.deepEqual(limited.calls, ["Review", "Apply"]);
  assert.equal(limited.outcome.kind, "blocked");
});

for (const { checker, changed, rounds, reason } of [
  { checker: "Verify", changed: false, rounds: 2, reason: "The checker reported findings again on unchanged inputs after repair." },
  { checker: "Verify", changed: true, rounds: 8, reason: "The checker reached the limit of 8 rounds." },
  { checker: "Review", changed: false, rounds: 2, reason: "The checker reported findings again on unchanged inputs after repair." },
] as const) {
  test("owner status and advance report a settled " + checker + " checker stop on " + (changed ? "the round limit" : "unchanged inputs"), async t => {
    const { f, id, run } = await receiptRun(t);
    const stages: TestStage[] = [];
    let completed = 0;
    const roundVerdict = (round: number) => changed ? finding
      : { ...finding, evidence: "Round " + round + " wording", findings: [{ ...issue, evidence: "Reworded " + round, expected: "Fix " + round }] };
    const outcome = await run.execute(stage => {
      stages.push(stage);
      if (checker === "Review") {
        if (stages.length === 1) return clean;
        if (stage === "Apply") return { result: blocked, decision: planRevision };
      }
      if (stage === "Apply" && completed && changed) f.snapshots.value = { ...domainEvidence, full: "repair-" + completed };
      return stage === checker ? roundVerdict(++completed) : proceed(stage);
    });
    assert.deepEqual(stages, checker === "Review" ? ["Review", "Apply", "Revise", "Review", "Revise", "Review"]
      : ["Review", ...Array.from({ length: rounds }, () => ["Apply", "Verify"]).flat()]);
    assert.equal(outcome.kind, "blocked");
    assert.match((outcome as { reason: string }).reason, /insufficient progress/);
    const saved = f.store.get(id);
    assert.deepEqual(saved.progress?.[checker], {
      rounds, fingerprint: changed ? "repair-" + (rounds - 1) : "input-hash", repaired: false,
    });
    if (checker === "Review") {
      assert.equal(saved.decision?.automatic, true);
      assert.equal(saved.revisedDecision, saved.decision!.id);
      assert.equal(saved.reviewedDecision, undefined);
    }
    const last = run.history.calls.at(-1)!;
    const receipt = last.result;
    assert.equal(receiptRoute(receipt).stop, true);
    Object.assign(run.history.run, { status: "succeeded", result: outcome, finishedAt: Date.now() });

    const cli = loopCommand(f.reload());
    const ctx = { threadId: "parent" } as Parameters<typeof cli>[1];
    const status = ["status", id, "--json"];
    const advance = ["advance", run.history.run.id, "--json"];
    const read = async (args: string[]) => {
      const response = await cli(args, ctx);
      assert.equal(response.exitCode, 0, response.stdout);
      return JSON.parse(response.stdout!);
    };

    f.hooks.queue = worker => worker === last.childThreadId ? [{ id: "fixture-pending" }] : [];
    const unsettled = await read(status);
    assert.match(unsettled.settlement, /queued work or retry/);
    assert.equal(unsettled.recovery, undefined);
    delete f.hooks.queue;

    last.result = { receipt: "fixture-conflicting-receipt" };
    assert.equal((await read(status)).recovery, undefined);
    last.result = receipt;

    const command = "bb openspec-loop resume " + id + " --json";
    const reports = [];
    for (const args of [status, advance]) {
      const report = await read(args);
      assert.equal(report.stockStatus, "succeeded");
      assert.deepEqual(report.runResult, outcome);
      assert.deepEqual([report.callId, report.callPhase, report.callChild, report.callResult],
        [last.id, checker, last.childThreadId, receipt]);
      assert.deepEqual(report.latest.result, roundVerdict(rounds));
      assert.deepEqual(report.stopReason, { kind: "checker-progress", evidence: reason });
      assert.equal(report.checkoutReleased, false);
      assert.equal(report.decision, undefined);
      assert.equal(report.settlement, undefined);
      reports.push(report);
    }
    assert.equal(f.dispatches.length, 1);
    const resumed = await cli(command.split(" ").slice(2), ctx);
    assert.equal(resumed.exitCode, 0, resumed.stdout);
    assert.equal(f.dispatches.length, 2);
    assert.equal(f.dispatches[1].entry, "review");
    if (checker === "Review") {
      assert.equal(f.dispatches[1].revisionId, saved.decision!.id);
      assert.deepEqual(f.store.get(id).decision, saved.decision);
    }
    for (const report of reports) {
      assert.equal(report.recovery?.kind, "resume");
      assert.equal(report.recovery.command, command);
      assert.deepEqual([report.recoverySummary.state, report.recoverySummary.action], ["owner-action", command]);
    }
  });
}

test("a clean recheck on unchanged inputs ends the cycle and clears the checker's progress", async t => {
  const { f, id, run } = await receiptRun(t);
  let verifies = 0;
  const outcome = await run.execute((stage) => stage === "Verify" && !verifies++ ? finding : proceed(stage));
  assert.equal(outcome.kind, "blocked");
  assert.equal(f.store.get(id).progress?.Verify, undefined);
  assert.equal((f.store.get(id).evidence?.Verify?.result as { kind: string }).kind, "clean");
});

test("owner status exposes frozen selections and comparable checker rounds", async t => {
  const { f, id, run } = await verifyReady(t);
  const initial = await f.api.status("parent", id);
  assert.deepEqual(initial?.phaseModels, f.store.get(id).args.phaseModels);
  await (await run.begin("Verify"))(finding);
  await (await run.begin("Apply"))(done);
  const changed = { ...domainEvidence, full: "changed candidate", implementation: "changed code" };
  f.snapshots.value = changed;
  await (await run.begin("Verify"))(finding);
  await (await run.begin("Apply"))(done);
  await (await run.begin("Verify"))({ ...finding, evidence: "Restated without changing the candidate" });
  const current = await f.api.status("parent", id);
  assert.deepEqual(current?.phaseModels, initial?.phaseModels);
  const rounds = current?.acceptedRounds.filter(round => round.phase === "Verify");
  assert.deepEqual(rounds?.map(round => [round.kind, round.sameWorkspace, round.findingLocations]), [
    ["findings", null, [issue.location]],
    ["findings", false, [issue.location]],
    ["findings", true, [issue.location]],
  ]);
  assert.equal(rounds?.at(-1)?.stopReason?.kind, "checker-progress");
  assert.equal(rounds?.at(-1)?.worker, run.history.calls.at(-1)?.childThreadId);
});

test("accepted evidence reaches a call after a reload and stock results stay distinct", async t => {
  const { f, id, run } = await receiptRun(t);
  await (await run.begin("Review"))(clean);
  await (await run.begin("Apply"))(done);
  const verify = await run.begin("Verify");
  const stockResult = await verify(longVerdict);
  assert.deepEqual(receiptKeys(stockResult), ["receipt"]);
  const verifyCall = run.history.calls.at(-1)!;
  verifyCall.result = longVerdict;
  await refused(run, "Apply", /Stock result differs from the independently recorded phase evidence/);
  verifyCall.result = stockResult;
  const reloaded = f.reload();
  const { thread } = run.spawn("Apply");
  const cleared = await reloaded.phase(thread, { handoff: id, attempt: f.store.get(id).args.attempt, phase: "Apply",
    action: "begin", roots: [workspace.checkout] });
  assert.ok("clearance" in cleared);
  assert.deepEqual(cleared.accepted.map(entry => entry.phase), ["Review", "Apply", "Verify"]);
  assert.deepEqual(cleared.accepted[2].result, longVerdict);
  assert.equal(cleared.rechecks?.Verify?.verdict, cleared.accepted[2].call);
  assert.notDeepEqual(stockResult, cleared.accepted[2].result);
});

test("a fresh resume starts a new checker cycle and a direct Verify keeps the checker's progress", async t => {
  const { f, id, run } = await receiptRun(t);
  await (await run.begin("Review"))(clean);
  await (await run.begin("Apply"))(done);
  await (await run.begin("Verify"))(finding);
  assert.equal(f.store.get(id).progress?.Verify?.rounds, 1);
  await (await run.begin("Apply"))(done);
  assert.equal(f.store.get(id).progress?.Verify?.repaired, true);
  run.cancel();
  const resumed = await f.api.resume("parent", id);
  assert.equal(f.store.get(id).progress, undefined);
});

test("a receipt run's direct Verify recovery revalidates the Apply receipt and refuses a conflicting one", async t => {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: clock });
  const { f, id, run } = await receiptRun(t);
  defer(run, f, outageError, [providerError(outageError)]);
  await assert.rejects(run.execute(stage => stage === "Verify" ? { fail: outageError } : proceed(stage)));
  const failedAt = run.history.calls.at(-1)!.finishedAt!;
  const apply = run.history.calls.find(call => call.phase === "Apply")!;
  const receipt = apply.result as { receipt: string };
  assert.match(receipt.receipt, /^loop-rc-v2:/);
  t.mock.timers.setTime(failedAt + 60_000);
  await f.api.advance("parent", run.history.run.id);
  assert.equal(f.dispatches.length, 2);
  const successor = f.dispatches[1];
  assert.equal(successor.entry, "verify");
  assert.ok(successor.verifyCheckpoint);
  assert.equal(f.store.get(id).submission?.reason, "recovery");
  // The successor's first Verify clearance rechecks stock's Apply result against the receipt Loop issued for that call.
  const again = await phaseRun(f, id);
  for (const conflicting of [{ receipt: receipt.receipt.replace(":done:", ":findings:") }, clean, { receipt: "unrecorded" }]) {
    apply.result = conflicting;
    await assert.rejects(again.open("Verify"), /stock Apply call differs/);
    again.history.calls.pop();
  }
  apply.result = receipt;
  await (await again.begin("Verify"))(finding);
  await (await again.begin("Apply"))(done);
  await (await again.begin("Verify"))(clean);
});

// A worker that fails after its refused begin must not let its replacement skip the same proof.
async function failedAfterRefusal(run: Awaited<ReturnType<typeof phaseRun>>, stage: TestStage, pattern: RegExp) {
  await assert.rejects(run.open(stage), pattern);
  const failed = run.history.calls.at(-1)!;
  run.fail(failed, "worker crashed before returning the refusal");
  return failed;
}

for (const stage of ["Apply", "Verify"] as const)
  test("the " + stage + " replacement of a worker that failed after a refused receipt check still needs the valid predecessor", async t => {
    const { f, id, run } = await receiptRun(t);
    await (await run.begin("Review"))(clean);
    if (stage === "Verify") await (await run.begin("Apply"))(done);
    const predecessor = run.history.calls.at(-1)!;
    const receipt = predecessor.result as { receipt: string };
    predecessor.result = { receipt: receipt.receipt.slice(0, -1) + (receipt.receipt.endsWith("0") ? "1" : "0") };
    const pattern = /differs from the independently recorded phase evidence at receipt/;
    await failedAfterRefusal(run, stage, pattern);
    const before = structuredClone(f.store.get(id));
    for (const reload of [false, true]) {
      const retry = run.spawn(stage);
      const api = reload ? f.reload() : f.api;
      await assert.rejects(api.phase(retry.thread, { handoff: id, attempt: before.args.attempt, phase: stage,
        action: "begin", roots: [workspace.checkout] }), pattern);
      assert.deepEqual(f.store.get(id), before);
      assert.match(f.store.get(id).beginRefusal!.error, pattern);
      run.history.calls.pop();
    }
    // With the proof restored the settled replacement completes the phase.
    predecessor.result = receipt;
    const retry = run.spawn(stage);
    await assert.rejects(retry.phase({ action: "begin", roots: [workspace.checkout] }), /no machine proof/);
  });

for (const stage of ["Apply", "Verify"] as const)
  test("an accepted " + stage + " whose return was lost keeps its verdict and grants no repeat", async t => {
    const { f, id, run } = await receiptRun(t);
    await (await run.begin("Review"))(clean);
    if (stage === "Verify") await (await run.begin("Apply"))(done);
    const first = await run.open(stage);
    await first.phase({ action: "result", result: stage === "Verify" ? clean : done });
    assert.equal(f.store.get(id).latest?.call, first.call.id);
    run.fail(first.call, "Worker ended after Loop accepted the result but before stock received it");
    await assert.rejects(run.open(stage), /no machine proof/);
    assert.equal(f.store.get(id).latest?.call, first.call.id);
    assert.deepEqual(f.store.get(id).latest?.result, stage === "Verify" ? clean : done);
  });

// A replacement of a worker that failed after a refused clearance must not turn history that lost the accepted
// predecessor into proof of a first call, and a refusal at either live read leaves the whole handoff unchanged.
for (const stage of ["Apply", "Verify"] as const) {
  const unchanged = async (f: Awaited<ReturnType<typeof receiptRun>>["f"], id: string, thread: string, pattern: RegExp, api = f.api) => {
    const before = structuredClone(f.store.get(id));
    await assert.rejects(api.phase(thread, { handoff: id, attempt: before.args.attempt, phase: stage,
      action: "begin", roots: [workspace.checkout] }), pattern);
    assert.deepEqual(omitRefusal(f.store.get(id)), omitRefusal(before));
  };
  const prepare = async (t: TestContext) => {
    const ctx = await receiptRun(t);
    await (await ctx.run.begin("Review"))(clean);
    if (stage === "Verify") await (await ctx.run.begin("Apply"))(done);
    return { ...ctx, predecessor: ctx.run.history.calls.at(-1)! };
  };
  test("the " + stage + " replacement after a failed refusal is refused when the accepted result is missing", async t => {
    const { f, id, run, predecessor } = await prepare(t);
    const receipt = predecessor.result;
    predecessor.result = null;
    await failedAfterRefusal(run, stage, /differs from the independently recorded phase evidence at receipt/);
    for (const reload of [false, true]) {
      const retry = run.spawn(stage);
      await unchanged(f, id, retry.thread, /at receipt/, reload ? f.reload() : f.api);
      run.history.calls.pop();
    }
    predecessor.result = receipt;
    const retry = run.spawn(stage);
    await unchanged(f, id, retry.thread, /no machine proof/);
  });
  test("the " + stage + " replacement after a failed refusal is refused when the accepted call is missing", async t => {
    const { f, id, run, predecessor } = await prepare(t);
    const receipt = predecessor.result;
    predecessor.result = null;
    const failed = await failedAfterRefusal(run, stage, /at receipt/);
    const prefix = run.history.calls.splice(0, run.history.calls.length - 1);
    assert.deepEqual(run.history.calls, [failed]);
    const retry = run.spawn(stage);
    await unchanged(f, id, retry.thread, /Stock|differs|missing/i);
    assert.equal(f.store.get(id).writerEvidence.grants.filter(w => w.phase === stage).length, 0);
    run.history.calls.pop();
    run.history.calls.unshift(...prefix);
    predecessor.result = receipt;
    const valid = run.spawn(stage);
    await unchanged(f, id, valid.thread, /no machine proof/);
  });
  for (const [read, description] of [[1, "initial"], [2, "final"]] as const) {
    test(stage + " refuses a missing accepted prefix on the " + description + " live read", async t => {
      const { f, id, run } = await prepare(t);
      const successor = run.spawn(stage);
      const history = f.stock.history;
      let reads = 0;
      f.stock.history = async (...args) => {
        const current = await history(...args);
        return ++reads === read ? { ...current, calls: [successor.call] } : current;
      };
      await unchanged(f, id, successor.thread, /Stock history is missing/);
      assert.equal(reads, read);
      f.stock.history = history;
      await successor.phase({ action: "begin", roots: [workspace.checkout] });
      await successor.opened();
      await successor.phase({ action: "result", result: stage === "Apply" ? done : clean });
      assert.equal(f.store.get(id).latest?.call, successor.call.id);
    });
  }
}

test("an initial direct Verify replacement after a failed checkpoint refusal revalidates the entry checkpoint", async t => {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: clock });
  const { f, id, run } = await receiptRun(t);
  defer(run, f, outageError, [providerError(outageError)]);
  await assert.rejects(run.execute(stage => stage === "Verify" ? { fail: outageError } : proceed(stage)));
  const failedAt = run.history.calls.at(-1)!.finishedAt!;
  const apply = run.history.calls.find(call => call.phase === "Apply")!;
  const receipt = apply.result as { receipt: string };
  t.mock.timers.setTime(failedAt + 60_000);
  await f.api.advance("parent", run.history.run.id);
  assert.equal(f.dispatches[1].entry, "verify");
  const again = await phaseRun(f, id);
  apply.result = { receipt: receipt.receipt.replace(":done:", ":findings:") };
  await assert.rejects(again.open("Verify"), /stock Apply call differs/);
  again.fail(again.history.calls.at(-1)!, "worker crashed before returning the refusal");
  const before = structuredClone(f.store.get(id));
  const retry = again.spawn("Verify");
  await assert.rejects(retry.phase({ action: "begin", roots: [workspace.checkout] }), /stock Apply call differs/);
  assert.deepEqual(omitRefusal(f.store.get(id)), omitRefusal(before));
  assert.equal(before.writerEvidence.grants.filter(w => w.attempt === before.args.attempt).length, 0);
  // Changed inputs still stop a replacement that would otherwise prove the Apply.
  apply.result = receipt;
  again.history.calls.pop();
  f.snapshots.value = { ...domainEvidence, full: "changed inputs" };
  const changed = again.spawn("Verify");
  await assert.rejects(changed.phase({ action: "begin", roots: [workspace.checkout] }), /Verify|checkpoint|inputs/i);
  f.snapshots.value = domainEvidence;
  again.history.calls.pop();
  // A matching checkpoint is necessary but does not prove a repeat is safe.
  const valid = again.spawn("Verify");
  await assert.rejects(valid.phase({ action: "begin", roots: [workspace.checkout] }), /no machine proof/);
  assert.equal(f.store.get(id).writerEvidence.grants.some(grant => grant.call === valid.call.id), false);
});

test("a long verdict clears its successor through the receipt and a shortened or reworded copy does not", async t => {
  const { run } = await receiptRun(t);
  const long = { ...clean, evidence: "Long repair evidence. ".repeat(400).trim(),
    checks: Array.from({ length: 40 }, (_, index) => "check " + index + " " + "output ".repeat(50)) };
  await (await run.begin("Review"))(long);
  const [review] = run.history.calls;
  const exact = review.result;
  for (const copy of [
    { ...(long as object), evidence: "input-hash Long repair evidence, paraphrased." },
    { ...long, checks: ["full suite passed"] },
  ]) {
    review.result = copy;
    await assert.rejects(run.open("Apply"), /differs from the independently recorded phase evidence at receipt/);
    run.history.calls.pop();
  }
  review.result = exact;
  await run.open("Apply");
});

// Two observers of one archive intent: the other saves its disposition while this one's observation is in flight.
type Saved = "success" | "inspection" | "identical" | "identical with a reconciliation note" | "identical clearing a reconciliation note";
const note = { at: 1, reason: "background pass", nextCheckAt: 2 };
async function concurrentArchive(t: TestContext, saved: Saved, returned: "success" | "inspection" | "different inspection") {
  const f = expiredArchive(t);
  const { api, store, r, hooks, held } = f;
  if (saved === "identical clearing a reconciliation note") store.reconciliation(r.id, note);
  const stale = store.get(r.id);
  const proposed = returned === "different inspection" ? { ...archiveOutcome(stale, "inspection"), observation: "disk-other" }
    : archiveOutcome(stale, returned);
  const winner = saved === "success" ? archiveOutcome(stale, "success")
    : saved === "inspection" ? { ...archiveOutcome(stale, "inspection"), observation: "disk-winner" } : proposed;
  hooks.observe = () => {
    store.finish(store.get(r.id), winner);
    if (saved === "identical with a reconciliation note") store.reconciliation(r.id, note);
    if (saved === "identical clearing a reconciliation note") store.reconciliation(r.id, undefined);
    return proposed;
  };
  const report = await api.status(r.owner, r.id, undefined, true);
  return { ...f, report, winner, proposed, held };
}
for (const [saved, returned] of [
  ["success", "inspection"], ["inspection", "success"], ["inspection", "different inspection"],
] as const) {
  test("a stale observer returning " + returned + " after the other saved " + saved + " keeps both holds and the saved evidence", async t => {
    const { store, r, report, winner, held, db } = await concurrentArchive(t, saved, returned);
    const row = store.get(r.id);
    assert.equal(row.closed, undefined);
    assert.equal(held(), r.id);
    assert.equal(report?.checkoutReleased, false);
    assert.match(report?.settlement ?? "", /changed concurrently/);
    assert.deepEqual(saved === "success" ? row.outcome : row.inspection, winner);
    assert.equal(saved === "success" ? row.inspection : row.outcome, undefined);
    assert.equal(db.prepare("SELECT count(*) FROM workflow_archive_holds").pluck().get(), 1);
  });
}
for (const saved of ["identical", "identical with a reconciliation note", "identical clearing a reconciliation note"] as const) {
  test("an identical concurrent inspection (" + saved + ") reports its discrepancies with no settlement error and both holds", async t => {
    const { store, r, report, proposed, held } = await concurrentArchive(t, saved, "inspection");
    assert.equal(report?.settlement, undefined);
    assert.equal(report?.disposition, "inspection");
    assert.equal(report?.checkoutReleased, false);
    assert.deepEqual(store.get(r.id).inspection, proposed);
    assert.equal(store.get(r.id).closed, undefined);
    assert.equal(held(), r.id);
  });
}

test("an unrelated storage error keeps saved evidence, both holds and reaches status", async t => {
  const { api, store, r, hooks, held, db } = expiredArchive(t);
  const earlier = { ...archiveOutcome(r, "inspection"), observation: "disk-earlier" };
  store.finish(store.get(r.id), earlier);
  hooks.observe = () => {
    db.exec("CREATE TRIGGER fail_write BEFORE UPDATE ON workflow_handoffs BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    return archiveOutcome(r, "inspection");
  };
  const report = await api.status(r.owner, r.id, undefined, true);
  assert.match(report?.settlement ?? "", /disk full/);
  assert.equal(report?.checkoutReleased, false);
  assert.deepEqual(store.get(r.id).inspection, earlier);
  assert.equal(held(), r.id);
});

// The parent's advance and the background reconcile settle one archive intent of a completed run, as when the Archive
// worker settles just as the parent gets the completion notice. The first observation is held until the other caller ran.
function racingArchive(t: TestContext) {
  const f = closeFixture(t, "Archive");
  f.store.reserve(f.r, { id: "intent", destination: "/archive/feature" } as NonNullable<typeof f.r.intent>, 4321,
    f.store.rootGeneration(f.r));
  const held = () => f.db.prepare("SELECT handoff FROM workflow_archive_holds").pluck().get();
  let release!: () => void, observing!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { observing = resolve; });
  let observed = 0;
  f.hooks.observe = async () => {
    observed++;
    observing();
    await released;
    return archiveOutcome(f.store.get(f.r.id), "success");
  };
  // The mocks settle in microtasks, so one timer turn lets the other caller run as far as it can.
  const turn = () => new Promise(resolve => setTimeout(resolve, 20));
  return { ...f, held, started, release, turn, observed: () => observed, generation: f.store.rootGeneration(f.r) };
}
for (const first of ["background reconcile", "parent advance"] as const) {
  test("when the " + first + " settles first, the other caller reports the closed archive and nothing settles twice", async t => {
    const { api, store, r, h, held, started, release, turn, observed, generation } = racingArchive(t);
    const parent = () => api.advance(r.owner, h.run.id);
    const leading = first === "parent advance" ? parent() : api.reconcile();
    await started;
    const trailing = first === "parent advance" ? api.reconcile() : parent();
    await turn();
    release();
    const [a, b] = await Promise.all([leading, trailing]);
    const report = (first === "parent advance" ? a : b) as Awaited<ReturnType<typeof parent>>;
    assert.equal(report.settlement, undefined);
    assert.equal(report.disposition, "confirmed-archive");
    assert.equal(report.checkoutReleased, true);
    assert.equal(observed(), 1);
    const row = store.get(r.id);
    assert.equal(row.closed, true);
    assert.equal(row.outcome?.kind, "success");
    assert.equal(held(), undefined);
    // Release advances the root generation once.
    assert.equal(store.rootGeneration(r), generation + 1);
  });
}
test("a conflicting disposition saved outside the settlement while the parent observes still fails and keeps both holds", async t => {
  const { api, store, r, h, held, started, release } = racingArchive(t);
  const parent = api.advance(r.owner, h.run.id);
  await started;
  const winner = { ...archiveOutcome(store.get(r.id), "inspection"), observation: "disk-winner" };
  store.finish(store.get(r.id), winner);
  release();
  const report = await parent;
  assert.match(report.settlement ?? "", /changed concurrently/);
  assert.equal(report.checkoutReleased, false);
  assert.equal(held(), r.id);
  assert.deepEqual(store.get(r.id).inspection, winner);
  assert.equal(store.get(r.id).outcome, undefined);
});
test("an observe error reaches the settling caller, and the caller that waited observes again and reports its own error", async t => {
  const { api, store, r, h, hooks, held, turn } = racingArchive(t);
  let calls = 0;
  hooks.observe = async () => {
    const call = ++calls;
    await turn();
    throw new Error("observe failed " + call);
  };
  const [advanced, status] = await Promise.all([api.advance(r.owner, h.run.id), api.status(r.owner, r.id)]);
  // Whichever caller settles first, each reports the error of its own observation.
  assert.deepEqual([advanced.settlement, status?.settlement].sort(), ["Error: observe failed 1", "Error: observe failed 2"]);
  assert.equal(calls, 2);
  assert.equal(store.get(r.id).closed, undefined);
  assert.equal(held(), r.id);
});
// The persistence boundary alone: only the identical inspection is reusable after the row moved.
test("finish reuses only an identical inspection on an otherwise unchanged open handoff", t => {
  const { store, r } = expiredArchive(t);
  const stale = store.get(r.id);
  const inspection = archiveOutcome(stale, "inspection");
  const saved = store.finish(stale, inspection);
  assert.deepEqual(store.finish(stale, structuredClone(inspection)), saved);
  // Key order and the independently written records do not matter.
  const reordered = Object.fromEntries(Object.entries(inspection).reverse()) as typeof inspection;
  store.reconciliation(r.id, note);
  store.quarantine(r.id, row => { row.quarantine = { at: 1, reason: "ambiguous-dispatch", missing: [] } as never; });
  assert.equal(store.finish(stale, reordered).inspection?.observation, inspection.observation);
  // Anything else keeps the original conflict.
  const conflict = /changed concurrently/;
  assert.throws(() => store.finish(stale, { ...inspection, differences: ["Another difference"] }), conflict);
  assert.throws(() => store.finish(stale, { ...inspection, observation: "other" }), conflict);
  assert.throws(() => store.finish(stale, archiveOutcome(stale, "success")), conflict);
  assert.throws(() => store.finish(stale, { ...inspection, intentId: "other" }), /changed concurrently|intent changed/);
  store.update(store.get(r.id), row => { row.applied = row.reviewed; row.started = !row.started; });
  assert.throws(() => store.finish(stale, inspection), conflict);
});
test("finish refuses a closed or confirmed record, or a changed intent, even for an identical inspection", t => {
  const { store, r } = expiredArchive(t);
  const stale = store.get(r.id);
  const inspection = archiveOutcome(stale, "inspection");
  store.finish(stale, inspection);
  store.update(store.get(r.id), row => { row.intent = { ...row.intent!, id: "moved" }; });
  assert.throws(() => store.finish(stale, inspection), /changed concurrently|intent changed/);
  store.update(store.get(r.id), row => { row.intent = { ...row.intent!, id: "intent" }; row.closed = true; });
  assert.throws(() => store.finish(stale, inspection), /changed concurrently|already recorded/);
  const other = expiredArchive(t);
  const open = other.store.get(other.r.id);
  other.store.finish(open, archiveOutcome(open, "success"));
  assert.throws(() => other.store.finish(open, archiveOutcome(open, "inspection")), /changed concurrently|already recorded/);
});

// Recovery summary: saved projection plus live status advice.
test("status summarises a scheduled recovery from saved fields and repeated reads dispatch and spend nothing", async t => {
  const { f, id, runId, failedAt } = await deferredApply(t);
  const first = (await f.api.status("parent", id))!;
  const advance = "bb openspec-loop advance " + runId + " --json";
  assert.deepEqual(first.recoverySummary, {
    state: "scheduled", cause: "Retry deferred for ENOTFOUND", checkpoint: first.recoverySummary.checkpoint,
    budget: { used: 0, remaining: 3 }, next: failedAt + 60_000, action: advance,
    protected: { checkout: f.store.get(id).workspace.checkout, change: f.store.get(id).request.change, archiveHold: false },
  });
  assert.ok(first.automaticSteps.length && first.recovery?.kind === "scheduled");
  for (let i = 0; i < 3; i++) await f.reload().status("parent", id);
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.store.get(id).recoveryBudget, undefined);
  t.mock.timers.setTime(failedAt + 60_000);
  const due = (await f.api.status("parent", id))!;
  assert.equal(due.recovery?.kind, "advance");
  assert.deepEqual([due.recoverySummary.state, due.recoverySummary.next, due.recoverySummary.action], ["waiting", failedAt + 60_000, advance]);
  assert.equal(f.dispatches.length, 1);
});

test("a deferral whose evidence changed before it was due reports the live resume, not the saved schedule", async t => {
  const { f, id, runId } = await deferredApply(t);
  await f.api.status("parent", id);
  f.store.update(f.store.get(id), r => { r.automatic!.find(s => s.kind === "deferral")!.signal = "ECONNRESET"; });
  assert.equal(recoverySummary(f.store.get(id)).state, "scheduled");
  const status = (await f.api.status("parent", id))!;
  assert.equal(status.recovery?.kind, "resume");
  assert.deepEqual([status.recoverySummary.state, status.recoverySummary.next, status.recoverySummary.action],
    ["owner-action", "unavailable", "bb openspec-loop resume " + id + " --json"]);
  assert.ok(runId);
});

test("an exhausted budget and a rejected resume ask for owner action with no schedule", async t => {
  const { f, id, runId } = await deferredApply(t);
  await f.api.status("parent", id);
  f.store.update(f.store.get(id), r => { r.recoveryBudget = { used: 3, slots: [] }; });
  const exhausted = (await f.api.status("parent", id))!.recoverySummary;
  assert.deepEqual([exhausted.state, exhausted.budget, exhausted.next], ["owner-action", { used: 3, remaining: 0 }, "unavailable"]);
  f.store.update(f.store.get(id), r => { r.recoveryBudget = { used: 1, slots: [{ attempt: "a", run: runId, reservedAt: 1, dispatchedAt: 2 }] }; r.rejectedResume = { attempt: "a", diagnostic: "stock said no" }; });
  const rejected = (await f.api.status("parent", id))!.recoverySummary;
  assert.deepEqual([rejected.state, rejected.cause], ["owner-action", "rejectedResume"]);
  assert.ok(!JSON.stringify(rejected).includes("stock said no"));
});

test("a stopped handoff and an unbound handoff keep unavailable facts instead of inventing them", async t => {
  const f = harness(t);
  const out = await f.api.start("parent", request);
  const bare = recoverySummary(f.store.get(out!.handoff));
  assert.deepEqual([bare.state, bare.cause, bare.checkpoint, bare.next, bare.action], ["running", "unavailable", "unavailable", "unavailable", "unavailable"]);
  const stopped = recoverySummary({ ...f.store.get(out!.handoff), ownerStopped: true });
  assert.deepEqual([stopped.state, stopped.cause], ["stopped", "ownerStopped"]);
  const closed = recoverySummary({ ...f.store.get(out!.handoff), closed: true });
  assert.equal(closed.state, "none");
});

test("a restored quarantine stays quarantined with the explicit resume as its action, in saved state and in status", async t => {
  const f = harness(t);
  const out = await f.api.start("parent", request);
  const id = out!.handoff;
  const quarantine = { at: 1, reason: "ambiguous-dispatch" as const, missing: ["run"],
    recheck: { command: "bb openspec-loop status " + id + " --json", instruction: "Recheck." } };
  f.store.quarantine(id, v => { v.quarantine = quarantine; });
  assert.equal(recoverySummary(f.store.get(id)).action, quarantine.recheck.command);
  f.store.quarantine(id, v => { v.quarantine = { ...quarantine, restored: { at: 2, evidence: "exact completion notice" } }; });
  const saved = recoverySummary(f.store.get(id));
  assert.deepEqual([saved.state, saved.action], ["quarantined", "bb openspec-loop resume " + id + " --json"]);
  const status = (await f.api.status("parent", id))!;
  assert.deepEqual([status.recoverySummary.state, status.recoverySummary.action], ["quarantined", saved.action]);
});

test("a handoff without the recovery policy claims no automatic slots", async t => {
  const f = harness(t);
  const out = await f.api.start("parent", request);
  const r = f.store.get(out!.handoff);
  assert.equal(recoverySummary({ ...r, args: { ...r.args, recovery: undefined } }).budget.remaining, 0);
  assert.equal(recoverySummary({ ...r, args: { ...r.args, recovery: { version: 1 } } }).budget.remaining, 3);
});

// Loop runs no repository command at Verify: the scripted verdicts drive the run and the assertions read Loop's saved record.
async function verifyReady(t: TestContext) {
  const f = harness(t);
  f.hooks.prepare = () => ({ id: "intent", verified: domainEvidence });
  const id = (await f.api.start("parent", request))!.handoff;
  const run = await phaseRun(f, id);
  await (await run.begin("Review"))(clean);
  await (await run.begin("Apply"))(done);
  return { f, id, run };
}

test("a clean Verify with zero findings and an empty checks list is accepted and reaches Archive", async (t) => {
  const { f, id, run } = await verifyReady(t);
  const verify = await run.begin("Verify");
  assert.ok(await verify({ ...clean, checks: [] }));
  const saved = f.store.get(id);
  assert.deepEqual(saved.verified, domainEvidence);
  assert.ok(saved.assessed);
  assert.equal("checkRuns" in saved, false);
  await run.open("Archive");
});

for (const route of ["initial", "replacement", "direct"] as const) {
  test(`a pending scope decision from ${route} Verify withholds Archive after a later clean verdict`, async t => {
    const ready = await verifyReady(t);
    const { f, id } = ready;
    let { run } = ready;
    if (route === "direct") {
      const { call: failed } = await run.open("Verify");
      run.fail(failed, "Verify interrupted");
      stopRun(run, "Verify interrupted");
      await f.api.resume("parent", id, true);
      assert.equal(f.store.get(id).args.entry, "verify");
      run = await phaseRun(f, id);
    }
    if (route === "replacement") {
      const first = await (await run.begin("Verify"))({ ...blocked, evidence: "Initial Verify block", retryable: true });
      assert.equal(receiptRoute(first).retryable, true);
    }
    const { phase, call } = await run.open("Verify");
    const request = { ...question, kind: "scope" as const };
    const original = { ...blocked, evidence: "Verify requires a scope decision" };
    const blockedReceipt = stockPhaseResult(await phase({ action: "result", result: original, decision: request }));
    assert.equal(receiptRoute(blockedReceipt).retryable, false);
    const decision = f.store.get(id).decision!;
    assert.ok(decision.id);
    assert.equal(decision.answer, undefined);

    let prepared = false;
    f.hooks.prepare = () => {
      prepared = true;
      return { id: "intent", verified: domainEvidence };
    };
    const submitted = { ...clean, evidence: "Follow-up Verify report" };
    call.result = stockPhaseResult(await phase({ action: "result", result: submitted }));
    call.status = "succeeded";
    await assert.rejects(run.open("Archive"), /Phase gate/);
    const saved = f.store.get(id);
    assert.deepEqual(receiptRoute(call.result), { kind: "clean", retryable: false, reroute: false, stop: true });
    assert.deepEqual(saved.latest?.result, submitted);
    assert.deepEqual(saved.latest?.blocker, { kind: "decision", evidence: decision.evidence });
    assert.deepEqual(saved.decision, decision);
    assert.equal(saved.decisionSources?.[decision.id].fromRequest, call.id);
    const acceptedBlock = saved.acceptances?.find(entry => entry.call === call.id && entry.superseded);
    assert.deepEqual(acceptedBlock?.result, original);
    assert.deepEqual(acceptedBlock?.requested, request);
    assert.equal(prepared, false);
    assert.equal(saved.verified, undefined);
    assert.equal(saved.assessed, undefined);

    run.cancel();
    await assert.rejects(f.api.resume("parent", id), /Answer the pending decision/);
    const answer = "Proceed within the agreed scope";
    f.api.answer("parent", id, saved.args.attempt, decision.id, answer);
    await f.reload().resume("parent", id);
    assert.notEqual(f.store.get(id).args.attempt, saved.args.attempt);
    const next = await phaseRun(f, id);
    const review = await next.open("Review");
    assert.ok("clearance" in review.cleared);
    const answered = review.cleared.answers?.find(entry => entry.id === decision.id);
    assert.ok(answered && "fromRequest" in answered);
    assert.equal(answered.answer, answer);
    assert.equal(answered.fromRequest, call.id);
    const accepted = review.cleared.accepted.find(entry => entry.call === call.id && !entry.acceptanceId);
    assert.deepEqual(accepted?.requested, request);
    assert.deepEqual(accepted?.result, original);
  });
}

test("native reassessment preserves a clean Verify and withholds Archive", async t => {
  const { f, id, run } = await verifyReady(t);
  f.hooks.prepare = () => { throw new Error("OpenSpec executable is unavailable"); };
  const verify = await run.begin("Verify");
  const submitted = { ...clean, evidence: "  Checks passed.\n" };
  await assert.rejects(verify({ ...submitted, findings: [issue] } as never), /Invalid Verify verdict/);
  assert.equal(f.store.get(id).latest?.phase, "Apply");
  assert.deepEqual(receiptRoute(await verify(submitted)), {
    kind: "clean", retryable: false, reroute: false, stop: true,
  });
  const saved = f.store.get(id);
  assert.deepEqual(saved.latest?.result, submitted);
  assert.match(saved.latest?.blocker?.evidence ?? "", /OpenSpec executable is unavailable/);
  assert.equal(saved.decision, undefined);
  assert.equal(saved.assessed, undefined);
  await assert.rejects(run.open("Archive"), /phase gate|clean Verify/i);
});

test("native reassessment preserves a clean Review and withholds Apply", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const run = await phaseRun(f, id);
  const review = await run.begin("Review");
  f.hooks.review = () => ({ findings: [issue], requirements: [] });
  const submitted = { ...clean, evidence: "  Review passed.\n" };
  await assert.rejects(review({ ...submitted, findings: [issue] } as never), /Invalid Review verdict/);
  assert.equal(f.store.get(id).latest, undefined);
  assert.deepEqual(receiptRoute(await review(submitted)), {
    kind: "clean", retryable: false, reroute: false, stop: true,
  });
  const saved = f.store.get(id);
  assert.deepEqual(saved.latest?.result, submitted);
  assert.match(saved.latest?.blocker?.evidence ?? "", /./);
  assert.equal(saved.reviewed, undefined);
  await assert.rejects(run.open("Apply"), /phase gate|Reviewed inputs/i);
});

test("a Verify finding takes the repair route, and Archive waits for a fresh independent clean Verify", async (t) => {
  const { f, id, run } = await verifyReady(t);
  await (await run.begin("Verify"))(finding);
  assert.equal(f.store.get(id).verified, undefined);
  assert.equal(f.store.get(id).progress?.Verify?.rounds, 1);
  assert.equal(f.store.get(id).assessed, undefined);
  await (await run.begin("Apply"))(done);
  await (await run.begin("Verify"))(clean);
  assert.deepEqual(f.store.get(id).verified, domainEvidence);
  await run.open("Archive");
});

test("a Verify result on changed inputs is refused", async (t) => {
  const { f, id, run } = await verifyReady(t);
  const { phase } = await run.open("Verify");
  f.snapshots.value.full = "changed-after-begin";
  await assert.rejects(phase({ action: "result", result: clean }), /checked inputs changed during Verify/);
  assert.equal(f.store.get(id).verified, undefined);
});

test("the Verify assignment asks for all agreed final checks and no assignment carries an archived-copy direction", async () => {
  const { calls } = await trace("review", [clean, done, finding, done, clean, done]);
  const verify = calls.find(({ stage }) => stage === "Verify")!.prompt;
  assertTestPreparation(verify);
  assert.match(verify, /Before returning clean, run all agreed final checks on the final candidate and record their results, even if an earlier worker ran them/);
  for (const { stage, prompt } of calls) {
    if (stage === "Apply" || stage === "Verify") assert.doesNotMatch(prompt, /archived result|scratch directory outside them/);
  }
});
