import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { openHandoffs, matches, type Request } from "../src/handoffs.ts";
import { assertLive, checkVerdict, loop } from "../src/loop.ts";
import { readHistory, stockRun, type History } from "../src/stock.ts";
import { workflowSource } from "../src/workflow.ts";
import type { Evidence } from "../src/host-contract.ts";

const workspace = {
  checkout: "/fixture",
  planningRoot: "/fixture",
  changeDir: "/fixture/openspec/changes/feature",
};
const target = {
  owner: "parent",
  hostId: "host",
  projectId: "project",
  environmentId: "environment",
  workspace,
  skills: {},
};
const request = { change: "feature", brief: "Original brief" };
const clean = { kind: "clean" as const, findings: [], checks: ["full suite"], evidence: "input-hash" };
const done = { ...clean, kind: "done" as const };
const issue = { location: "feature.ts:3", expected: "Handle all inputs", evidence: "Empty input failed" };
const finding = { ...clean, kind: "findings" as const, findings: [issue] };
const blocked = { ...clean, kind: "blocked" as const, evidence: "Owner decision required" };
const domainEvidence = {
  full: "input-hash",
  meaning: "plan",
  plan: "plan",
  mainSpecs: "specs",
  implementation: "code",
  gitStatus: [],
} as unknown as Evidence;
function harness(t: TestContext) {
  const hooks: { [method: string]: (input: any) => unknown } = {};
  const published = new Map<string, History>();
  const workers = new Map<string, { callId: string; runId: string; archived?: boolean; environmentId?: string }>();
  const db = new Database(":memory:");
  t.after(() => db.close());
  let history: History | undefined;
  const reads: string[] = [];
  const snapshots = { value: { ...domainEvidence } };
  const stock = {
    validate: async (_script: string) => ({ valid: true as const }),
    list: async () => (history ? [history.run] : []),
    history: async (id: string, _complete?: boolean) => {
      if (published.has(id)) return published.get(id)!;
      if (!history) throw Error("missing stock history");
      return history;
    },
    stop: async () => ({}),
  };
  const mock = {
    pluginId: "openspec-loop",
    storage: { database: () => db },
    server: { loopbackBaseUrl: "fixture" },
    sdk: {
      threads: {
        list: async ({ archived, includeHidden, environmentId }: { archived?: boolean; includeHidden: boolean; environmentId?: string }) => {
          assert.equal(includeHidden, true);
          return [...workers].filter(([, w]) => archived === undefined || !!w.archived === archived)
            .filter(([, w]) => !environmentId || environmentId === (w.environmentId ?? "environment"))
            .map(([id, w]) => ({ id, lifecycleOwnerThreadId: "parent", environmentId: w.environmentId ?? "environment",
              status: "idle", runtime: { displayStatus: "idle" }, queuedWork: "none", hasPendingInteraction: false,
              activity: { activeBackgroundAgentCount: 0, activeBackgroundCommandCount: hooks.commands?.(id) ?? 0, activeWorkflowCount: 0 },
              ...hooks.listed?.(id) as object }));
        },
        experimental_listPluginMetadata: async ({ pluginId, threadIds }: {pluginId: string; threadIds: string[]}) => {
          assert.equal(pluginId, "workflows");
          return { threads: threadIds.map(threadId => ({
            threadId, metadata: { workflowWorker: 1, originThreadId: "parent", ...workers.get(threadId) }
          })) };
        },
        queue: { list: async ({threadId}: {threadId: string}) => hooks.queue?.(threadId) ?? [] },
        interactions: { list: async ({ threadId }: { threadId: string }) =>
          hooks.interactions ? hooks.interactions(threadId) : [] },
        get: async ({ threadId }: { threadId: string }) => ({
          id: threadId,
          originPluginId: threadId === "parent" ? null : "workflows",
          lifecycleOwnerThreadId: "parent",
          runtime: { displayStatus: "idle" },
          queuedMessageCount: 0,
          activeBackgroundAgentCount: 0,
          environmentId: workers.get(threadId)?.environmentId ?? "environment",
          projectId: "project",
          providerId: "codex",
          status: "idle",
          ...hooks.thread?.(threadId) as object,
        }),
      },
      environments: {
        get: async () => ({
          id: "environment",
          hostId: "host",
          path: "/fixture",
          status: "ready",
          hostLifecycle: "active",
          projectId: "project",
        }),
      },
      skills: { list: async () => ({ skills: [] }) },
    },
    hosts: {
      experimental_client: () => ({
        call: async (method: string, input: { name?: string }, options: {hostId: string}) => {
          if (method === "processes") assert.equal(options.hostId, target.hostId);
          reads.push(method);
          if (hooks[method]) return hooks[method](input);
          switch (method) {
            case "nativeSkill":
              return { name: input.name, path: "/" + input.name, digest: "abc" };
            case "preflight":
              return workspace;
            case "snapshot":
              return snapshots.value;
            case "admit":
              return { workspace, handoff: { identity: "admitted", plan: "plan", mainSpecs: "specs" } };
            case "identity":
              return history?.run.args && (history.run.args as { entry: string }).entry === "propose"
                ? null
                : "admitted";
            case "review":
            case "processes":
              return [];
            case "writable":
              return true;
            default:
              throw Error(method);
          }
        },
      }),
    },
  };
  const reload = () => loop(mock as unknown as BbPluginApi, () => stock);
  const api = reload();
  const store = openHandoffs(db);
  function publish(id: string, phase: string) {
    const r = store.get(id);
    history = {
      run: stockRun.parse({
        type: "run",
        id: "stock-" + r.args.attempt,
        originThreadId: r.owner,
        projectId: "project",
        environmentId: "environment",
        args: r.args,
        sourceHash: createHash("sha256").update(workflowSource).digest("hex"),
        resumedFromRunId: r.predecessor,
        status: "running",
        phase,
      }),
      calls: [
        {
          type: "call",
          id: "call",
          providerRetryAttempts: 0,
          phase,
          source: "live",
          status: "running",
          childThreadId: "child",
          result: null,
        },
      ],
    };
    published.set(history.run.id, history);
    workers.set("child", { callId: "call", runId: history.run.id });
    return history;
  }
  return { api, reload, store, db, reads, publish, snapshots, stock, hooks, workers };
}

test("stock model rejection leaves start and resume without a new submission", async (t) => {
  const { api, store, publish, stock } = harness(t);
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
  const history = publish(started.handoff, "Propose");
  await api.status("parent", started.handoff);
  history.run.status = history.calls[0].status = "cancelled";
  const bound = store.get(started.handoff);
  stock.validate = reject;
  await assert.rejects(api.resume("parent", bound.id), unavailable);
  assert.deepEqual(store.get(bound.id), bound);
});

test("start resolves skills for Codex from a different parent provider", async (t) => {
  const { api, store, hooks } = harness(t);
  hooks.thread = () => ({ providerId: "claude-code" });
  const names: string[] = [];
  hooks.nativeSkill = ({ checkout, provider, name }) => {
    assert.equal(checkout, workspace.checkout);
    assert.equal(provider, "codex");
    names.push(name);
    return { name, path: "/codex/" + name, digest: "abc" };
  };
  const started = await api.start("parent", { ...request, fromExistingPlan: true });
  assert.ok(started && "args" in started && started.submit);
  assert.deepEqual(names, ["openspec-update-change", "openspec-apply-change", "openspec-verify-change"]);
  const record = store.get(started.handoff);
  assert.equal(record.skillProvider, "codex");
  assert.deepEqual(started.args.skills, record.skills);
  assert.equal(record.skills.Propose, undefined);
  assert.equal(record.skills.Apply?.path, "/codex/openspec-apply-change");
});

test("legacy resume replaces skill selections once the worker provider can resolve them", async (t) => {
  const { api, store, publish, hooks } = harness(t);
  const legacySkills = { Apply: { name: "openspec-apply-change", path: "/legacy/apply", digest: "old" } };
  const { record } = store.create({ ...target, skills: legacySkills }, request);
  const previous = publish(record.id, "Propose");
  await api.status(record.owner, record.id);
  previous.run.status = previous.calls[0].status = "cancelled";
  const bound = store.get(record.id);

  hooks.nativeSkill = () => null;
  await assert.rejects(api.resume(record.owner, record.id), /requires one resolvable installed skill/);
  assert.deepEqual(store.get(record.id), bound);

  hooks.nativeSkill = ({ provider, name }) => {
    assert.equal(provider, "codex");
    return { name, path: "/codex/" + name, digest: "new" };
  };
  const resumed = await api.resume(record.owner, record.id);
  assert.ok(resumed && "args" in resumed && resumed.submit);
  const migrated = store.get(record.id);
  assert.notEqual(migrated.args.attempt, bound.args.attempt);
  assert.equal(migrated.predecessor, previous.run.id);
  assert.equal(migrated.skillProvider, "codex");
  assert.equal(migrated.skills.Apply?.path, "/codex/openspec-apply-change");
  assert.deepEqual(resumed.args.skills, migrated.skills);
  assert.deepEqual(previous.run.args, bound.args);

  const replacement = publish(record.id, "Propose");
  await api.status(record.owner, record.id);
  replacement.run.status = replacement.calls[0].status = "cancelled";
  hooks.nativeSkill = () => { throw Error("Pinned skills should be reused"); };
  const retried = await api.resume(record.owner, record.id);
  assert.ok(retried && "args" in retried && retried.submit);
  assert.deepEqual(retried.args.skills, migrated.skills);
});

test("legacy resume with an archive intent observes without resolving phase skills", async (t) => {
  const { api, store, publish, hooks } = harness(t);
  const { record } = store.create(target, request);
  const previous = publish(record.id, "Archive");
  await api.status(record.owner, record.id);
  previous.run.status = previous.calls[0].status = "cancelled";
  const bound = store.get(record.id);
  const intent = { id: "archive-intent", destination: "/archive/feature" } as NonNullable<typeof bound.intent>;
  store.reserve(bound, intent, 4321, store.rootGeneration(bound));
  hooks.nativeSkill = () => { throw Error("Archive should not resolve phase skills"); };
  hooks.observe = ({ intent: observed, settled }) => {
    assert.deepEqual(observed, intent);
    assert.equal(settled, true);
    return { kind: "success", intentId: intent.id };
  };
  const resumed = await api.resume(record.owner, record.id);
  assert.ok(resumed && "args" in resumed && resumed.submit);
  assert.equal(resumed.args.entry, "reconcile");
  assert.equal(resumed.args.intent, intent.id);
  const reconciling = store.get(record.id);
  assert.deepEqual(reconciling.intent, intent);
  assert.equal(reconciling.skillProvider, undefined);
  assert.equal(reconciling.outcome, undefined);
});

test("confirmed archive and checks remain visible when stock history becomes unavailable", async (t) => {
  const { api, store, publish, stock } = harness(t);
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
  const { api, store, publish, stock } = harness(t);
  const { record } = store.create(target, request);
  const previous = publish(record.id, "Propose");
  previous.run.status = "succeeded";
  previous.calls[0].status = "succeeded";
  previous.calls[0].result = done;
  await api.status(record.owner, record.id);

  const history = stock.history;
  stock.history = async (id) => {
    stock.history = history;
    assert.equal(id, previous.run.id);
    const resumed = await api.resume(record.owner, record.id);
    assert.ok(resumed && "args" in resumed && resumed.submit);
    const replacement = publish(record.id, "Review");
    replacement.calls[0].childThreadId = "replacement-child";
    const bound = await api.status(record.owner, record.id);
    assert.equal(bound?.workflowId, replacement.run.id);
    assert.equal(bound?.attempt, resumed.args.attempt);
    assert.equal(bound?.stockStatus, "running");
    return history(id);
  };

  const delayed = await api.status(record.owner, record.id);
  assert.equal(delayed?.workflowId, previous.run.id);
  assert.equal(delayed?.attempt, record.args.attempt);
  assert.equal(delayed?.stockStatus, "succeeded");
  assert.equal(delayed?.phase, "Propose");
  assert.equal(delayed?.child, "child");
  assert.deepEqual(delayed?.stockResult, done);
});

test("duplicate prepare reserves once and lost launch acknowledgement binds only the matching live worker", async (t) => {
  const { api, store, publish, reads } = harness(t);
  const attempts = await Promise.all([api.start("parent", request), api.start("parent", request)]);
  const winner = attempts.find((v) => v?.submit)!;
  assert.equal(attempts.filter((v) => v?.submit).length, 1);
  const id = winner.handoff,
    record = store.get(id);
  const input = {
    handoff: id,
    attempt: record.args.attempt,
    phase: "Propose" as const,
    action: "begin" as const,
    roots: ["/fixture"],
  };
  const h = publish(id, "Propose");
  await assert.rejects(api.phase("child", input), /Wait read-only/);
  assert.ok(!reads.includes("writable"));
  assert.equal((await api.status("parent", id))?.workflowId, h.run.id);
  await assert.rejects(api.phase("copied-args", input), /No clearance/);
  assert.ok(!reads.includes("writable"));
  assert.ok(await api.phase("child", input));
  assert.equal(reads.filter((r) => r === "writable").length, 1);
  await assert.rejects(api.start("parent", { ...request, brief: "other" }), /owns/);
  await assert.rejects(api.stop("sibling", id), /owning parent/);
  assert.throws(() => api.answer("parent", id, "old", "old", "proceed"), /Stale/);
  const separate = { ...h, run: { ...h.run, id: "different-stock-run", originThreadId: "sibling" } };
  assert.throws(() => assertLive(store.get(id), separate, "child", "Propose"), /No clearance/);
  assert.ok(!matches(store.get(id), separate.run));
});

test("legacy conflict, missing dependency, and skill mismatch fail before writes", async (t) => {
  const { api, store, db, stock, publish } = harness(t);
  stock.validate = async () => {
    throw Error("Workflows unavailable");
  };
  await assert.rejects(api.start("parent", request), /unavailable/);
  assert.equal(store.rows().length, 0);
  stock.validate = async () => ({ valid: true });
  db.exec("CREATE TABLE runs(body TEXT)");
  db.prepare("INSERT INTO runs VALUES (?)").run(
    JSON.stringify({ ...target, id: "legacy", request, state: "stopped", phase: "archive" }),
  );
  await assert.rejects(api.start("parent", request), /legacy.*archive/);
  db.exec("DELETE FROM runs");
  const first = await api.start("parent", request);
  const r = store.get(first!.handoff);
  publish(r.id, "Propose");
  await api.status("parent", r.id);
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Propose" as const };
  await api.phase("child", { ...scope, action: "begin", roots: ["/fixture"] });
  await assert.rejects(
    api.phase("child", { ...scope, action: "opened", source: "/wrong", digest: "abc" }),
    /differs/,
  );
  await assert.rejects(api.phase("child", { ...scope, action: "created" }), /Open the selected/);
  assert.ok(!store.get(r.id).clearance?.opened);
  assert.equal(
    (
      (await api.phase("child", {
        ...scope,
        action: "result",
        result: { ...done, kind: "blocked", evidence: "Selected source unreadable" },
      })) as typeof done
    ).kind,
    "blocked",
  );
});

test("changed handoff and changed reviewed inputs withhold the first writer", async (t) => {
  const { api, store, snapshots, publish } = harness(t);
  const out = await api.start("parent", { ...request, fromExistingPlan: true });
  const r = store.get(out!.handoff),
    h = publish(r.id, "Review");
  await api.status("parent", r.id);
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Review" as const };
  snapshots.value.plan = "different";
  await assert.rejects(api.phase("child", { ...scope, action: "begin" }), /changed since admission/);
  snapshots.value.plan = "plan";
  await api.phase("child", { ...scope, action: "begin" });
  const accepted = await api.phase("child", { ...scope, action: "result", result: clean });
  h.calls[0] = { ...h.calls[0], status: "succeeded", result: accepted };
  h.calls.push({
    ...h.calls[0],
    id: "next",
    phase: "Apply",
    status: "running",
    childThreadId: "implementer",
  });
  snapshots.value.full = "changed";
  await assert.rejects(
    api.phase("implementer", { ...scope, phase: "Apply", action: "begin", roots: ["/fixture"] }),
    /Reviewed inputs changed/,
  );
  h.run.status = "cancelled";
  h.calls[1].status = "cancelled";
  const resumed = await api.resume("parent", r.id);
  assert.ok(
    resumed &&
      "args" in resumed &&
      resumed.args.attempt !== r.args.attempt &&
      resumed.args.entry === "review",
  );
});

type FixtureVerdict = { kind: string; evidence: string; findings: (typeof issue)[]; checks: string[] };
type WorkerOptions = {
  phase: string;
  title: string;
  provider: string;
  model: string;
  reasoningLevel: string;
};
async function trace(entry: string, results: FixtureVerdict[]) {
  const calls: { stage: string; prompt: string; title: string; options: WorkerOptions }[] = [];
  // Execute the exact packaged script against canned stock call responses.
  const execute = Object.getPrototypeOf(async () => {}).constructor(
    "args",
    "agent",
    "phase",
    workflowSource.slice(workflowSource.indexOf("const text =")),
  );
  const outcome = await execute(
    { entry, change: "feature", workspace, skills: {} },
    (prompt: string, opts: WorkerOptions) => {
      calls.push({ stage: opts.phase, prompt, title: opts.title, options: opts });
      assert.ok(results.length, "Unexpected " + opts.phase);
      return results.shift();
    },
    () => {},
  );
  return { outcome, calls };
}
test("the packaged workflow pins the worker selection in every phase", async () => {
  const normal = await trace("propose", [done, finding, done, clean, done, finding, done, clean, done]);
  const recovery = await trace("reconcile", [done]);
  const calls = [...normal.calls, ...recovery.calls];
  assert.deepEqual(calls.map(c => c.stage), [
    "Propose", "Review", "Revise", "Review", "Apply", "Verify", "Apply", "Verify", "Archive", "Archive",
  ]);
  for (const { options } of calls) {
    assert.equal(options.provider, "codex");
    assert.equal(options.model, "gpt-6.2-sol");
    assert.equal(options.reasoningLevel, "medium");
  }
});
test("only Archive follows nextAction and submits its observation directly to stock", async () => {
  const { calls } = await trace("propose", [done, finding, done, clean, done, clean, done]);
  for (const { stage, prompt } of calls) {
    if (stage === "Archive") {
      assert.match(prompt, /single nextAction/);
      assert.match(prompt, /run-helper.*nextAction.handoff and nextAction.attempt/);
      assert.match(prompt, /For observe, call openspec_loop_phase observe directly/);
      assert.match(prompt, /directly via bb_workflow_result.*confirmed archive path and recorded checks.*inspection report/);
      assert.doesNotMatch(prompt, /openspec_loop_phase result/);
    } else {
      assert.match(prompt, /Call openspec_loop_phase result.*bb_workflow_result/);
    }
  }
});

test("independent rechecks follow partial repairs with all boxes checked, including corrected cached verdicts", async () => {
  assert.throws(() => checkVerdict("Verify", { ...clean, checks: [" "] }));
  assert.throws(() => checkVerdict("Review", { ...clean, findings: [issue] }));
  const other = { ...finding, evidence: "changed-input", findings: [{ ...issue, location: "feature.ts:8" }] };
  const { calls, outcome } = await trace("propose", [
    done,
    { ...clean, findings: [issue] },
    clean,
    done,
    { ...clean, checks: [" "] },
    finding,
    done,
    other,
    done,
    clean,
    done,
  ]);
  assert.deepEqual(
    calls.map((c) => c.stage),
    [
      "Propose",
      "Review",
      "Review",
      "Apply",
      "Verify",
      "Verify",
      "Apply",
      "Verify",
      "Apply",
      "Verify",
      "Archive",
    ],
  );
  assert.match(calls[6].prompt, /Empty input failed/);
  assert.match(calls[7].prompt, /feature.ts:3/);
  assert.match(calls[9].prompt, /feature.ts:8/);
  assert.equal(calls[9].title, "Verifier · feature");
  assert.equal(outcome.kind, "done");
  assert.equal((await trace("review", [finding, done, finding])).outcome.kind, "blocked");
  assert.equal((await trace("revise", [done, clean, blocked])).calls[0].stage, "Revise");
});

test("a material plan decision belongs to the current owner, attempt and question", async (t) => {
  const { api, store, publish } = harness(t);
  const out = await api.start("parent", { ...request, fromExistingPlan: true });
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
      evidence: "Requirement conflicts with the brief.",
      consequence: "Revise and review.",
      planRevision: true,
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
  assert.ok(next && "args" in next && next.args.entry === "revise");
  assert.equal(next.args.decision?.id, question.id);
  assert.match(next.args.decision!.answer, /original requirement/);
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

test("missing, unreadable and changed installed skill files block the cleared writer before edits", async (t) => {
  const { mkdtemp, readFile, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  // @ts-expect-error The ACP fixture uses a standalone JS resource reader.
  const { readInstalledSkill } = await import("./fixtures/read-installed-skill.mjs");
  const directory = await mkdtemp(join(tmpdir(), "loop-skill-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "SKILL.md");
  await writeFile(path, "Changed skill");
  const marker = join(directory, "workspace.txt");
  await writeFile(marker, "unmodified");
  for (const [problem, source, catalog] of [
    ["missing", path, []],
    ["unreadable", directory, [{ id: "native", name: "openspec-propose", filePath: directory }]],
    ["mismatched", path, [{ id: "native", name: "openspec-propose", filePath: path }]],
  ] as const) {
    const { api, store, publish } = harness(t);
    const handoff = (await api.start("parent", request))!.handoff;
    const r = store.get(handoff);
    const selected = { name: "openspec-propose", path: source, skillId: "native", digest: "abc" };
    store.update(r, (record) => {
      record.skills.Propose = selected;
    });
    publish(r.id, "Propose");
    await api.status("parent", r.id);
    const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Propose" as const };
    await api.phase("child", { ...scope, action: "begin", roots: ["/fixture"] });
    // The real CLI is synchronous in the fixture. Capture the same operations
    // and pass the terminal verdict through the actual Loop phase endpoint.
    const read = readInstalledSkill(
      "Propose",
      selected,
      catalog,
      (operation: string, payload: { digest?: string; result?: typeof blocked }) => {
        if (operation === "opened" && payload.digest !== selected.digest)
          throw Error("Opened skill digest differs");
        return payload.result;
      },
    );
    assert.equal(read.blocked.kind, "blocked", problem);
    assert.match(read.blocked.evidence, /Propose could not open openspec-propose/);
    assert.equal(
      ((await api.phase("child", { ...scope, action: "result", result: read.blocked })) as typeof blocked)
        .kind,
      "blocked",
    );
    assert.equal(store.get(r.id).clearance?.opened, undefined);
    assert.equal(await readFile(marker, "utf8"), "unmodified");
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
    r.verified = domainEvidence;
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
  assert.deepEqual(correction.nextAction, cleared.nextAction);
  assert.deepEqual(reads.slice(start), ["snapshot"]);
  assert.equal(writes(), count);
  assert.deepEqual(db.serialize(), before);
  await assert.rejects(api.phase("other-child", observe), /No clearance/);
  await assert.rejects(api.phase("child", { ...observe, attempt: "expired" }), /current, bound/);
  snapshots.value = { ...domainEvidence, full: "changed" };
  await assert.rejects(api.phase("child", observe), /Fresh clean Verify/);
  snapshots.value = domainEvidence;

  hooks.gate = () => true;
  await api.phase("child", { ...scope, action: "authorize", pid: 4321 });
  assert.equal(record.args.intent, undefined);
  const existing = await api.phase("child", begin);
  assert.ok(existing && "nextAction" in existing && existing.nextAction?.kind === "observe");
  assert.deepEqual(existing.nextAction, { kind: "observe", instruction: "Call openspec_loop_phase observe." });
  hooks.processes = () => [4321];
  const held = db.serialize();
  await assert.rejects(api.phase("child", observe), /requires settlement/);
  assert.deepEqual(db.serialize(), held);
});

test("two cleared Archives cannot authorize across a completed peer write", async (t) => {
  const { api, store, publish, hooks } = harness(t);
  async function ready(owner: string) {
    const ws = { ...workspace, checkout: "/" + owner, changeDir: workspace.changeDir + owner };
    const { record: r } = store.create({ ...target, owner, workspace: ws }, { ...request, change: owner });
    const h = publish(r.id, "Archive");
    store.update(r, (v) => {
      v.workflowId = h.run.id;
      v.verified = domainEvidence;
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
      store.finish(store.get(peer.handoff), { kind: "success", intentId: "peer" } as NonNullable<
        ReturnType<typeof store.get>["outcome"]
      >);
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
  const { api, store, publish, snapshots } = harness(t);
  const r = store.get((await api.start("parent", { ...request, fromExistingPlan: true }))!.handoff);
  const h = publish(r.id, "Apply");
  store.update(r, (v) => {
    v.workflowId = h.run.id;
    v.reviewed = domainEvidence;
  });
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Apply" as const };
  await api.phase("child", { ...scope, action: "begin" });
  await api.phase("child", {
    ...scope,
    action: "opened",
    source: r.skills.Apply!.path,
    digest: r.skills.Apply!.digest,
  });
  snapshots.value = {
    ...domainEvidence,
    meaning: "different",
    full: "changed",
    completedTasks: ["- [x] Check greeting"],
  };
  const result = await api.phase("child", { ...scope, action: "result", result: done });
  assert.ok(result && "kind" in result && result.kind === "blocked");
  const decision = store.get(r.id).decision!;
  assert.equal(decision.planRevision, true);
  assert.match(decision.consequence, /Check greeting/);
  h.run.status = "succeeded";
  h.calls[0].status = "succeeded";
  await assert.rejects(api.resume("parent", r.id), /pending decision/);
  api.answer("parent", r.id, scope.attempt, decision.id, "Revise with the new criterion");
  const next = await api.resume("parent", r.id);
  assert.ok(next && "args" in next && next.args.entry === "revise");
  assert.equal(next.args.decision?.id, decision.id);
  const resumed = publish(r.id, "Revise");
  await api.status("parent", r.id);
  resumed.calls = [];
  const execute = Object.getPrototypeOf(async () => {}).constructor(
    "args",
    "agent",
    "phase",
    workflowSource.slice(workflowSource.indexOf("const text =")),
  );
  const stages: string[] = [];
  await execute(
    next.args,
    async (prompt: string, { phase }: { phase: "Revise" | "Review" | "Apply" | "Verify" }) => {
      stages.push(phase);
      const call = {
        id: phase,
        source: "live",
        status: "running",
        childThreadId: phase,
        phase,
        type: "call" as const,
        result: null as unknown,
      };
      resumed.calls.push(call);
      const context = { attempt: next.args.attempt, handoff: r.id, phase };
      await api.phase(phase, { ...context, action: "begin" });
      const skill = r.skills[phase as "Apply" | "Verify" | "Revise"];
      if (skill)
        await api.phase(phase, { ...context, action: "opened", source: skill.path, digest: skill.digest });
      if (phase === "Apply") {
        assert.match(prompt, /Check greeting/);
        assert.match(prompt, /Revisit affected completed tasks/);
        assert.equal(store.get(r.id).reviewed?.meaning, "different");
      }
      const verdict =
        phase === "Review" ? clean : phase === "Verify" ? { ...clean, kind: "blocked" as const } : done;
      call.result = await api.phase(phase, { ...context, action: "result", result: verdict });
      call.status = "succeeded";
      return call.result;
    },
    () => {},
  );
  assert.deepEqual(stages, ["Revise", "Review", "Apply", "Verify"]);
});

test("interrupting Propose after created resumes the owned proposal before Review", async (t) => {
  const { api, store, publish, hooks } = harness(t);
  const r = store.get((await api.start("parent", request))!.handoff);
  const h = publish(r.id, "Propose");
  await api.status("parent", r.id);
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Propose" as const };
  await api.phase("child", { ...scope, action: "begin" });
  await api.phase("child", {
    ...scope,
    action: "opened",
    source: r.skills.Propose!.path,
    digest: r.skills.Propose!.digest,
  });
  hooks.identity = () => "owned";
  await api.phase("child", { ...scope, action: "created" });
  h.run.status = "cancelled";
  h.calls[0].status = "cancelled";
  const next = await api.resume("parent", r.id);
  assert.ok(next && "args" in next && next.args.entry === "propose" && next.args.existingProposal);
  const resumed = publish(r.id, "Propose");
  await api.status("parent", r.id);
  const current = { ...scope, attempt: next.args.attempt };
  await api.phase("child", { ...current, action: "begin" });
  await api.phase("child", {
    ...current,
    action: "opened",
    source: r.skills.Propose!.path,
    digest: r.skills.Propose!.digest,
  });
  await api.phase("child", { ...current, action: "result", result: done });
  resumed.run.status = "cancelled";
  resumed.calls[0].status = "succeeded";
  const completed = await api.resume("parent", r.id);
  assert.ok(completed && "args" in completed && completed.args.entry === "review");
});

for (const scenario of ["Propose", "Revise", "Apply", "Apply repair", "Verify"] as const)
  test(scenario + " checks the store mapping at clearance and skill opening", async (t) => {
    const stage = scenario === "Apply repair" ? "Apply" : scenario;
    const explicit = stage === "Propose" || stage === "Apply";
    const { api, store, publish, hooks } = harness(t);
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
    if (stage !== "Propose") {
      for (const root of [original, other]) {
        const changeDir = join(root, "openspec", "changes", request.change);
        await mkdir(changeDir);
        await writeFile(join(changeDir, "tasks.md"), "- [ ] Work in " + root);
      }
    }
    const baseline = await readTree(other);
    const h = publish(r.id, stage);
    await api.status("parent", r.id);
    hooks.identity = () => (stage === "Propose" ? null : "owned");
    store.update(store.get(r.id), (v) => {
      if (stage !== "Propose") {
        v.proposed = "owned";
        v.proposalComplete = true;
      }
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
        source: r.skills[stage]!.path,
        digest: r.skills[stage]!.digest,
      }),
      /planning root changed/,
    );
    assert.ok(!store.get(r.id).clearance?.opened);
    h.run.status = "cancelled";
    h.calls.at(-1)!.status = "cancelled";
    const resumed = await api.resume("parent", r.id);
    assert.ok(resumed && "args" in resumed);
    publish(r.id, stage);
    await api.status("parent", r.id);
    await assert.rejects(
      api.phase("child", { ...scope, attempt: resumed.args.attempt, action: "begin" }),
      /planning root changed/,
    );
    assert.deepEqual(await readTree(other), baseline);
  });

test("shipped workflow corrects an invalid saved Verify via the live phase handler", async (t) => {
  const { api, store, publish, hooks } = harness(t);
  const r = store.get((await api.start("parent", { ...request, fromExistingPlan: true }))!.handoff);
  const h = publish(r.id, "Review");
  await api.status("parent", r.id);
  hooks.prepare = () => ({ id: "prepared", destination: "archive", verified: domainEvidence });
  const execute = Object.getPrototypeOf(async () => {}).constructor(
    "args",
    "agent",
    "phase",
    workflowSource.slice(workflowSource.indexOf("const text =")),
  );
  const stages: string[] = [];
  let verifies = 0;
  h.calls = [];
  type Stage = "Review" | "Apply" | "Verify" | "Archive";
  await execute(
    r.args,
    async (_prompt: string, options: { phase: Stage }) => {
      const stage = options.phase;
      stages.push(stage);
      const id = "call-" + stages.length,
        thread = "worker-" + stages.length;
      const call = {
        type: "call" as const,
        id,
        phase: stage,
        source: "live",
        status: "running",
        childThreadId: thread,
        result: null as unknown,
      };
      h.calls.push(call);
      const scope = { phase: stage, handoff: r.id, attempt: r.args.attempt };
      if (stage === "Verify" && verifies === 1) {
        call.phase = "Archive";
        await assert.rejects(
          api.phase(thread, { ...scope, phase: "Archive", action: "begin" }),
          /Invalid Verify/,
        );
        call.phase = stage;
      }
      await api.phase(thread, { ...scope, action: "begin" });
      const selected = r.skills[stage as "Apply" | "Verify"];
      if (selected)
        await api.phase(thread, {
          ...scope,
          action: "opened",
          source: selected.path,
          digest: selected.digest,
        });
      if (stage === "Verify") verifies++;
      if (stage === "Verify" && verifies === 1) {
        // Historical stock success has no valid independently accepted result.
        call.result = { ...clean, checks: [" "] };
      } else {
        const result =
          stage === "Apply"
            ? done
            : stage === "Verify" && verifies === 2
              ? finding
              : stage === "Archive"
                ? { ...clean, kind: "blocked" as const }
                : clean;
        call.result = await api.phase(thread, { ...scope, action: "result", result });
      }
      call.status = "succeeded";
      return call.result;
    },
    () => {},
  );
  assert.deepEqual(stages, ["Review", "Apply", "Verify", "Verify", "Apply", "Verify", "Archive"]);
});

type TestStage = "Review" | "Revise" | "Apply" | "Verify" | "Archive";
type TestDecision = { question: string; evidence: string; consequence: string; planRevision: boolean };

// Drive the shipped script and Loop endpoint with distinct stock calls and workers.
async function phaseRun(f: ReturnType<typeof harness>, id: string) {
  const r = f.store.get(id);
  const history = f.publish(id, "Review");
  await f.api.status(r.owner, id);
  history.calls = [];
  async function begin(stage: TestStage) {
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
    };
    history.calls.push(call);
    const scope = { handoff: id, attempt: r.args.attempt, phase: stage };
    await f.api.phase(thread, { ...scope, action: "begin", roots: [workspace.checkout] });
    const skill = r.skills[stage as keyof typeof r.skills];
    if (skill)
      await f.api.phase(thread, { ...scope, action: "opened", source: skill.path, digest: skill.digest });
    return async (
      result:
        | typeof done
        | typeof clean
        | typeof finding
        | (Omit<typeof clean, "kind"> & { kind: "blocked" }),
      decision?: TestDecision,
    ) => {
      call.result = await f.api.phase(thread, { ...scope, action: "result", result, decision });
      call.status = "succeeded";
      return call.result;
    };
  }
  function cancel() {
    history.run.status = "cancelled";
    for (const call of history.calls) if (call.status === "running") call.status = "cancelled";
  }
  async function execute(
    respond: (phase: TestStage, prompt: string) =>
      | Parameters<Awaited<ReturnType<typeof begin>>>[0]
      | { stockOnly: unknown },
  ) {
    const script = Object.getPrototypeOf(async () => {}).constructor(
      "args",
      "agent",
      "phase",
      workflowSource.slice(workflowSource.indexOf("const text =")),
    );
    await script(
      r.args,
      async (prompt: string, { phase }: { phase: TestStage }) => {
        const finish = await begin(phase);
        const result = respond(phase, prompt);
        if ("stockOnly" in result) {
          // Stock saved a result without an accepted Loop verdict.
          const call = history.calls.at(-1)!;
          call.result = result.stockOnly;
          call.status = "succeeded";
          return call.result;
        }
        return finish(result);
      },
      () => {},
    );
  }
  return { begin, cancel, execute };
}

for (const checker of ["Review", "Verify"] as const)
  test(checker + " keeps repair evidence through invalid correction verdicts", async (t) => {
    const f = harness(t);
    const id = (await f.api.start("parent", { ...request, fromExistingPlan: true }))!.handoff;
    f.hooks.prepare = () => ({ id: "intent", verified: domainEvidence });
    const run = await phaseRun(f, id);
    const repair = { ...done, evidence: "Fixed empty input handling", checks: ["Exercised the empty case"] };
    const writer = checker === "Review" ? "Revise" : "Apply";
    const invalid =
      checker === "Review"
        ? { ...clean, findings: [{ location: "other.ts", evidence: "Unrelated", expected: "Recheck" }] }
        : { ...clean, checks: [" "] };
    let visits = 0;
    const stages: TestStage[] = [];
    await run.execute((stage, prompt) => {
      stages.push(stage);
      if (stage === checker) {
        visits++;
        if (visits === 1) return finding;
        for (const field of [...Object.values(issue), repair.evidence, ...repair.checks])
          assert.ok(prompt.includes(field), `missing on ${checker} visit ${visits}: ${field}`);
        if (visits > 2) assert.match(prompt, /Invalid checker verdict/);
        if (visits < 4) return { stockOnly: invalid };
        return clean;
      }
      if (stage === writer && visits === 1) {
        assert.ok(prompt.includes(issue.location));
        return repair;
      }
      if (stage === "Archive" || (checker === "Review" && stage === "Apply")) {
        assert.equal(visits, 4);
        assert.ok(!prompt.includes(issue.location));
        return { ...done, kind: "blocked" };
      }
      return stage === "Review" ? clean : done;
    });
    const prefix = checker === "Review" ? [] : ["Review", "Apply"];
    const next = checker === "Review" ? "Apply" : "Archive";
    assert.deepEqual(stages, [...prefix, checker, writer, checker, checker, checker, next]);
  });

for (const checker of ["Review", "Verify"] as const)
  test(checker + " rechecks located findings and repair evidence after cancellation", async (t) => {
    const f = harness(t);
    const id = (await f.api.start("parent", { ...request, fromExistingPlan: true }))!.handoff;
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
    const located = await (await run.begin(checker))(finding);
    const repair = {
      ...done,
      evidence: "Handled empty input in the repaired file",
      checks: ["Ran the empty input regression"],
    };
    const acceptedRepair = await (await run.begin(checker === "Review" ? "Revise" : "Apply"))(repair);
    run.cancel();
    const resumed = await f.api.resume("parent", id);
    assert.ok(resumed && "args" in resumed);
    assert.deepEqual(resumed.args.rechecks?.[checker], { verdict: located, repairs: [acceptedRepair] });
    const fresh = await phaseRun(f, id);
    let checked = false;
    await fresh.execute((stage, prompt) => {
      if (stage === checker) {
        checked = true;
        for (const word of [...Object.values(issue), repair.evidence, ...repair.checks])
          assert.ok(prompt.includes(word), word);
        return clean;
      }
      if (stage === "Review" || stage === "Verify") return clean;
      if (stage === "Archive") return { ...clean, kind: "blocked" };
      return done;
    });
    assert.ok(checked);
    fresh.cancel();
    const next = await f.api.resume("parent", id);
    assert.ok(next && "args" in next && !next.args.rechecks?.[checker]);
  });

test("owner answers stay ordered and only accepted Revise work advances the pending decision", async (t) => {
  const f = harness(t);
  const id = (await f.api.start("parent", { ...request, fromExistingPlan: true }))!.handoff;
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
    assert.ok(out && "args" in out);
    assert.equal(out.args.entry, entry);
    assert.equal(out.args.revisionId, revision);
    return out.args;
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
  await checked.execute((stage, prompt) => {
    stages.push(stage);
    const assignment = JSON.parse(/^Assignment (.*)$/m.exec(prompt)![1]);
    assert.deepEqual(
      assignment.answers.map((a: { answer: string }) => a.answer),
      [first, second, third],
    );
    return stage === "Review" ? clean : stage === "Verify" ? stop : done;
  });
  assert.deepEqual(stages, ["Review", "Apply", "Verify"]);
  checked.cancel();
  const after = await f.api.resume("parent", id);
  assert.ok(after && "args" in after && !after.args.revisionId);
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
  const phases = ["Propose", "Review", "Apply", "Verify", "Archive"];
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
    r.latest = { phase, child: "child", call: "call", fingerprint: "hash", attempt: r.args.attempt, result: blocked };
  });
  return { ...f, h, r: f.store.get(record.id) };
}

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
  const { api, store, hooks, publish, stock, workers } = f;
  const { record } = store.create(target, request);
  const runs: History[] = [];
  hooks.queue = id => id === "original-worker" ? [{ payload: { kind: "retry" } }] : [];
  for (const name of ["original", "middle", "bound"]) {
    const h = publish(record.id, "Propose");
    runs.push(h);
    workers.delete("child");
    const callId = name + "-call", workerId = name + "-worker";
    Object.assign(h.calls[0], { id: callId, childThreadId: workerId });
    workers.set(workerId, { callId, runId: h.run.id, archived: name !== "bound" });
    assert.equal((await api.status(record.owner, record.id))?.workflowId, h.run.id);
    h.run.status = h.calls[0].status = "succeeded";
    h.calls[0].result = blocked;
    h.run.result = { kind: "blocked", prior: blocked };
    if (name !== "bound") {
      const resumed = await api.resume(record.owner, record.id);
      assert.ok(resumed?.submit && "resumeRunId" in resumed && resumed.resumeRunId === h.run.id);
    }
  }
  delete hooks.queue;
  const [original, middle, bound] = runs;
  original.run.sourceHash = "older-workflow-source";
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
    await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owns/);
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
  assert.ok(next?.submit && next.handoff !== r.id);
  assert.equal(store.get(next.handoff).workspace.checkout, r.workspace.checkout);
});

test("an unresolved archive intent takes the existing inspection route before close reads ancestry", async t => {
  const { api, db, store, r, hooks, historyReads } = await resumedCloseFixture(t);
  const intent = { id: "archive-held", destination: "/archive/feature" } as NonNullable<typeof r.intent>;
  store.reserve(r, intent, 4321, store.rootGeneration(r));
  const held = store.get(r.id);
  await assert.rejects(api.close(r.owner, r.id), /Inspect unresolved archive intent archive-held at \/fixture/);
  assert.deepEqual(historyReads, []);
  assert.deepEqual(store.get(r.id), held);
  hooks.observe = input => {
    assert.deepEqual(input, { intent, settled: true });
    return { kind: "inspection", intentId: intent.id, differences: ["Archive proof is incomplete."] };
  };
  const result = await api.resume(r.owner, r.id);
  assert.ok(result && "disposition" in result);
  assert.equal(result.disposition, "inspection");
  assert.equal(result.submit, false);
  assert.equal(store.get(r.id).closed, undefined);
  assert.deepEqual(db.prepare("SELECT handoff,intent FROM workflow_archive_holds").all(),
    [{ handoff: r.id, intent: intent.id }]);
});

test("close requires exact binding, complete calls and positive worker and queue evidence", async t => {
  const f = closeFixture(t);
  const { api, r, h, hooks, store } = f;
  const reject = async (reason: RegExp) => {
    await assert.rejects(api.close(r.owner, r.id), reason);
    assert.deepEqual(store.get(r.id), r);
    await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owns/);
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
  h.run.error = "Cancelled";
  await reject(new RegExp("Conflicting error for succeeded run " + h.run.id));
  h.run.error = null;
  h.calls = [];
  await reject(/recorded call call/);
  h.calls = structuredClone(cleanRun.calls);
  const call = h.calls.at(-1)!;
  call.status = "running";
  await reject(/Call call is running/);
  call.status = "succeeded";
  call.error = "Worker failed during dispatch";
  await reject(/Conflicting error for succeeded call call/);
  call.error = null;
  call.result = done;
  await reject(/conflicting stock evidence/);
  call.result = blocked;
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
  assert.deepEqual(observed.sort(), ["child", "propose-worker", "replacement", "review-worker"]);
});

test("close waits for the worker's BB interactions while preserving the unanswered Loop decision", async t => {
  const { api, store, r, hooks } = closeFixture(t);
  store.update(r, row => {
    row.decision = { id: "question", question: "Which authentication method?", evidence: "partial edits",
      consequence: "Select a method", planRevision: false };
  });
  const before = store.get(r.id);
  const reject = async () => {
    await assert.rejects(api.close(r.owner, r.id), /worker child for call call.*interaction/i);
    assert.deepEqual(store.get(r.id), before);
    await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owns/);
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
  store.update(r, row => {
    row.latest = { ...row.latest!, call: "propose", child: "propose-worker", phase: "Propose", result: done };
  });
  h.run.status = h.calls.at(-1)!.status = "running";
  h.calls.at(-1)!.childThreadId = "replacement";
  workers.set("replacement", { callId: "call", runId: h.run.id });
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Review" as const };
  await api.phase("replacement", { ...scope, action: "begin" });
  h.run.result = h.calls.at(-1)!.result = await api.phase("replacement", { ...scope, action: "result", result: blocked });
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

test("close rejects calls after a terminal verdict and accepts checker corrections and repairs", async t => {
  const { api, store, r, h, workers } = closeFixture(t);
  const review = h.calls.find(c => c.id === "review")!;
  review.result = blocked;
  await assert.rejects(api.close(r.owner, r.id), /Conflicting call call \(Apply\) after call review/);
  assert.deepEqual(store.get(r.id), r);
  review.result = finding;
  const repair = { ...review, id: "repair", phase: "Revise", result: done, childThreadId: "writer" };
  const correction = { ...review, id: "correction", result: done, childThreadId: "checker" };
  const recheck = { ...review, id: "recheck", result: finding, childThreadId: "rechecker" };
  for (const c of [repair, correction, recheck])
    workers.set(c.childThreadId, { callId: c.id, runId: h.run.id });
  h.calls.splice(-1, 0, repair, correction, recheck);
  await assert.rejects(api.close(r.owner, r.id), /after call recheck: expected workflow end/);
  h.calls[h.calls.indexOf(recheck)] = { ...recheck, result: clean };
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

test("close accepts terminal repair and correction evidence returned by the stock script", async t => {
  for (const results of [
    [done, finding, blocked],
    [done, finding, done, finding],
    [done, clean, done, finding, done, ...Array<FixtureVerdict>(7).fill({ ...clean, checks: [" "] })],
  ]) {
    const { api, store, r, h, workers } = closeFixture(t, "Propose");
    const { calls, outcome } = await trace(r.args.entry, [...results]);
    const template = h.calls[0];
    workers.clear();
    h.calls = calls.map(({ stage }, index) => {
      const id = "c" + index, childThreadId = "worker-" + index;
      workers.set(childThreadId, { callId: id, runId: h.run.id });
      return { ...template, id, childThreadId, phase: stage, result: results[index] };
    });
    h.run.phase = h.calls.at(-1)!.phase;
    h.run.result = outcome;
    store.update(r, row => {
      row.clearance = { ...row.clearance!, call: "c0", child: "worker-0" };
      row.latest = { ...row.latest!, call: "c0", child: "worker-0", result: done };
    });
    assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
  }
});

test("a successful run must have received the final call's verdict", async t => {
  const { api, store, r, h } = closeFixture(t);
  h.calls.at(-1)!.status = "failed";
  h.calls.at(-1)!.result = null;
  await assert.rejects(api.close(r.owner, r.id), new RegExp("run " + h.run.id + " is succeeded, call call is failed"));
  h.calls.at(-1)!.status = "succeeded";
  h.calls.at(-1)!.result = blocked;
  h.run.result = { kind: "blocked", applied: done };
  await assert.rejects(api.close(r.owner, r.id), /Conflicting result.*final call call/);
  assert.deepEqual(store.get(r.id), r);
  h.run.result = { kind: "blocked", applied: blocked };
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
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
          await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owns/);
        }
        delete wire.result;
        delete wire.resultAvailable;
      }
      call.result = done;
      await assert.rejects(api.close(r.owner, r.id), /conflicting stock evidence for recorded call call/);
      assert.deepEqual(store.get(r.id), r);
      await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owns/);
      call.result = retained;
      assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
    }
  }
});

test("an interrupted call with only stock evidence still needs a usable retained verdict", async t => {
  const { api, store, r, h } = closeFixture(t);
  store.update(r, row => { delete row.latest; });
  const before = store.get(r.id);
  const call = h.calls.at(-1)!;
  h.run.status = call.status = "cancelled";
  h.run.error = "Cancelled";
  h.run.result = null;
  for (const result of [{ kind: "blocked" }, { ...blocked, extra: true },
    { ...blocked, findings: [{ ...issue, extra: true }] }]) {
    call.result = result;
    await assert.rejects(api.close(r.owner, r.id), /invalid stock verdict for call call/);
    assert.deepEqual(store.get(r.id), before);
    await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owns/);
  }
  call.result = blocked;
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
});

test("only an owner with a bound handoff can close, while plain stop remains resumable", async t => {
  const { api, store, publish, stock } = harness(t);
  const { record: r } = store.create(target, request);
  const h = publish(r.id, "Review");
  await assert.rejects(api.close(r.owner, r.id), /Unbound submission/);
  assert.equal(store.get(r.id).workflowId, undefined);
  const duplicate = await api.start(r.owner, request);
  assert.equal(duplicate?.submit, false);
  assert.equal(duplicate?.handoff, r.id);
  for (const owner of ["child", "sibling"]) await assert.rejects(api.close(owner, h.run.id), /owning parent/);
  assert.throws(() => store.create({ ...target, owner: "sibling" }, { ...request, change: "other" }), /claims/);
  await assert.rejects(api.close(r.owner, h.run.id), /is running/);
  stock.stop = async () => { h.run.status = h.calls.at(-1)!.status = "cancelled"; return {}; };
  await api.stop(r.owner, r.id);
  assert.equal(store.get(r.id).closed, undefined);
  const resumed = await api.resume(r.owner, r.id);
  assert.ok(resumed?.submit && "resumeRunId" in resumed && resumed.resumeRunId === h.run.id);
  await assert.rejects(api.close(r.owner, r.id), /Unbound resume/);
  assert.equal(store.get(r.id).workflowId, undefined);
});

test("old IDs retain the owner's disposition, blocked phase and evidence across reload and history expiry", async t => {
  for (const phase of ["Apply", "Archive"]) {
    const { api, store, reload, r, h, stock, reads } = closeFixture(t, phase);
    store.update(r, row => {
      if (phase === "Apply") row.decision = { id: "question", question: "Which authentication method?", evidence: "partial edits", consequence: "Select a method", planRevision: false };
      else {
        row.assessed = { id: "assessment" } as typeof row.assessed;
        row.latest = { ...row.latest!, phase: "Verify", call: "verify", child: "verify-worker", result: clean };
      }
    });
    const original = store.get(r.id);
    const key = phase === "Archive" ? h.run.id : r.id;
    const [closed, simultaneous] = await Promise.all([api.close(r.owner, key), api.close(r.owner, key)]);
    assert.deepEqual(simultaneous, closed);
    assert.deepEqual(reads, []);
    assert.deepEqual(store.get(r.id), { ...original, closed: true, ownerClosure: closed.ownerClosure });
    assert.equal(closed.phase, phase);
    assert.deepEqual(closed.ownerClosure?.callResult, blocked);
    assert.equal(closed.disposition, "owner-closed");
    assert.equal(closed.stockStatus, "succeeded");
    assert.equal(closed.submit, false);
    const fresh = await api.start(r.owner, { change: "other", brief: "Move on" });
    assert.ok(fresh?.submit && fresh.handoff !== r.id);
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
        assert.ok((await api.resume(r.owner, r.id))?.submit);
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
      row.verified = domainEvidence;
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
      };
      await assert.rejects(api.phase("child", input), /changed concurrently/);
      assert.equal(store.get(r.id).intent, undefined);
      assert.equal(store.get(r.id).closed, true);
    }
  }
});

test("a delayed repeated begin checks the record at the final clearance boundary", async t => {
  const { api, store, r, h, hooks, stock } = closeFixture(t, "Review");
  store.update(r, row => {
    row.clearance!.opened = true;
    row.latest = { ...row.latest!, call: "propose", child: "propose-worker", phase: "Propose", result: done };
  });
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
    return [];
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
  const next = await api.start(r.owner, { change: "unrelated", brief: "Another root" });
  assert.ok(next?.submit);
  const reopened = reload();
  assert.equal((await reopened.status(r.owner, r.id))?.disposition, "owner-closed");
  await assert.rejects(reopened.close("peer", b.id), /Inspect unresolved archive intent protected/);
  hooks.preflight = () => ({ ...workspace, changeDir: workspace.changeDir + "-new" });
  hooks.thread = () => ({ originPluginId: null });
  await assert.rejects(reopened.start("fresh", { change: "fresh", brief: "shared root" }), /unresolved intent protected/);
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
      await assert.rejects(api.start(r.owner, { ...request, change: "other" }), /owns/);
    };
    cache(1);
    await reject(/Cached call review follows live call propose/);
    cache(0);
    const [propose, review] = h.calls;
    for (const currentId of [propose.id, h.calls.at(-1)!.id]) {
      propose.replayedFromCallId = currentId;
      await reject(new RegExp("call propose references current-run call " + currentId));
    }
    propose.replayedFromCallId = "";
    await reject(/worker or retry of call propose/);
    propose.replayedFromCallId = "old-review";
    review.replayedFromCallId = "old-propose";
    await reject(/call propose references old-review.*old-run at index 0 \(old-propose\)/);
    propose.replayedFromCallId = "old-propose";
    await reject(/call review references old-propose.*old-run at index 1/);
    review.replayedFromCallId = "old-review";
    for (const attempts of [1, undefined, null, "0"]) {
      propose.repairAttempts = attempts;
      await reject(/call propose requires zero recorded repairAttempts/);
    }
    propose.repairAttempts = 0;

    const origin = previous.calls[1];
    previous.run.error = "Cancelled";
    await reject(/Conflicting error for succeeded run old-run/);
    previous.run.error = null;
    origin.error = "Worker failed during dispatch";
    await reject(/Conflicting error for succeeded call old-review/);
    origin.error = null;
    for (const patch of [{ cacheKey: null }, { status: "cancelled" }, { result: done }, { phase: "Apply" }]) {
      const saved = { ...origin };
      Object.assign(origin, patch);
      await reject(/call review.*old-run at index 1/);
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
  replay.repairAttempts = 1;
  replay.replaySource = "same-run";
  h.run.replaySafetyVersion = 1;
  for (const currentId of [replay.id, h.calls.at(-1)!.id]) {
    replay.replayedFromCallId = currentId;
    await assert.rejects(api.close(r.owner, r.id), new RegExp("call propose references current-run call " + currentId));
    assert.deepEqual(store.get(r.id), r);
  }
  for (const unknown of ["old-call", "", undefined]) {
    replay.replayedFromCallId = unknown;
    await assert.rejects(api.close(r.owner, r.id), /call propose.*local execution/i);
    assert.deepEqual(store.get(r.id), r);
  }
  replay.replayedFromCallId = null;
  assert.equal((await api.close(r.owner, r.id)).disposition, "owner-closed");
});

test("a terminal run without calls can only have reached its entry phase", async t => {
  for (const [entry, firstPhase] of [["propose", "Propose"], ["review", "Review"], ["revise", "Revise"]] as const) {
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
  ["failed", "Propose dispatch failed", "Missing failure evidence"],
  ["cancelled", "Cancelled by owner", "Missing cancellation reason"],
]) {
  test(status + " before the first call needs a reason that survives reload", async t => {
    const { api, store, publish, workers, stock, reload } = harness(t);
    const { record } = store.create(target, request);
    const h = publish(record.id, "Propose");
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
      await assert.rejects(api.start(bound.owner, { ...request, change: "other" }), /owns/);
    }
    h.run.error = reason;
    assert.equal((await api.close(bound.owner, bound.id)).disposition, "owner-closed");
    stock.history = async () => { throw Error("history expired"); };
    const report = await reload().status(bound.owner, h.run.id);
    assert.equal(report?.stockStatus, "unavailable");
    assert.equal(report?.phase, "Propose");
    assert.equal(report?.ownerClosure?.callId, null);
    assert.equal(report?.ownerClosure?.stockError, h.run.error);
  });
}

test("stock failure details survive history expiry, while missing history before close preserves the claim", async t => {
  const { api, store, r, h, stock } = closeFixture(t);
  const history = stock.history;
  stock.history = async () => { throw Error("history expired"); };
  await assert.rejects(api.close(r.owner, r.id), /Cannot verify stock history.*expired/);
  assert.deepEqual(store.get(r.id), r);
  stock.history = history;
  h.run.status = h.calls.at(-1)!.status = "failed";
  h.run.result = h.calls.at(-1)!.result = null;
  h.run.error = "Workflow failed";
  h.calls.at(-1)!.error = "Worker output lost";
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
