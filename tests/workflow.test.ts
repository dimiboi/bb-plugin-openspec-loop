import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { openHandoffs, matches, type Request } from "../src/handoffs.ts";
import { assertLive, checkVerdict, loop } from "../src/loop.ts";
import { stockRun, type History } from "../src/stock.ts";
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
const blocked = { ...clean, kind: "blocked", evidence: "Owner decision required" };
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
  const db = new Database(":memory:");
  t.after(() => db.close());
  let history: History | undefined;
  const reads: string[] = [];
  const snapshots = { value: { ...domainEvidence } };
  const stock = {
    validate: async () => ({ valid: true as const }),
    list: async () => (history ? [history.run] : []),
    history: async (id: string) => {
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
        get: async ({ threadId }: { threadId: string }) => ({
          id: threadId,
          environmentId: "environment",
          projectId: "project",
          providerId: "codex",
          status: "idle",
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
        call: async (method: string, input: { name?: string }) => {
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
  const api = loop(mock as unknown as BbPluginApi, () => stock);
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
          phase,
          source: "live",
          status: "running",
          childThreadId: "child",
          result: null,
        },
      ],
    };
    published.set(history.run.id, history);
    return history;
  }
  return { api, store, db, reads, publish, snapshots, stock, hooks };
}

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
async function trace(entry: string, results: FixtureVerdict[]) {
  const calls: { stage: string; prompt: string; title: string }[] = [];
  // Execute the exact packaged script against canned stock call responses.
  const execute = Object.getPrototypeOf(async () => {}).constructor(
    "args",
    "agent",
    "phase",
    workflowSource.slice(workflowSource.indexOf("const text =")),
  );
  const outcome = await execute(
    { entry, change: "feature", workspace, skills: {} },
    (prompt: string, opts: { phase: string; title: string }) => {
      calls.push({ stage: opts.phase, prompt, title: opts.title });
      assert.ok(results.length, "Unexpected " + opts.phase);
      return results.shift();
    },
    () => {},
  );
  return { outcome, calls };
}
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
