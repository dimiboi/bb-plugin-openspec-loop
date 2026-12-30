import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
// @ts-expect-error The ACP fixture is standalone Node JavaScript.
import { admission, scriptedParent } from "./fixtures/scripted-parent.mjs";

const handoff = "fixture-handoff";
const thread = "thr_fixture_parent";
const current = "loop_fixture_current";
const next = "loop_fixture_successor";
const epoch = 1_800_000_000_000;
function binding(runId: string, predecessor: string | null, state: string) {
  const attempt = runId + "-attempt";
  return { handoff, runId, attempt, execution: { runId, attempt, state, active: state === "running",
    callId: runId + "-call", handoffId: handoff, ownerThreadId: thread, predecessor } };
}
const receipt = binding(current, null, "completed");
const successor = binding(next, current, "running");
const decision = { id: "fixture-decision", kind: "scope", planRevision: true };
const notice = `OpenSpec Loop Review run ${current} ended (completed).`;
const matchNotice = (message: string) => /OpenSpec Loop (\w+) run (loop_[\w-]+) ended \(\w+\)\./.exec(message)!;
const finishing = { ...receipt, settling: { run: current, since: epoch } };
const held = { ...finishing, disposition: "confirmed-archive", checkoutReleased: false, phase: "Archive" };
const closed = { ...held, checkoutReleased: true, settling: undefined };
const blocker = { ...held, settling: undefined, settlement: "Fixture process scan unavailable" };
const history = successor;
type Event = { action: string; [key: string]: unknown };
type Response = object | string | ((clock: { now(ms: number): void; jumpWall(ms: number): void; arm(ms: number): void }) => object);

function fixture(t: TestContext, responses: Response[], concurrent = false, composer?: object) {
  const root = mkdtempSync(join(tmpdir(), "loop-scripted-parent-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "submission.json"), JSON.stringify(receipt));
  let elapsed = 0;
  let wallDelta = 0;
  const now = (ms: number) => { elapsed += ms; };
  const jumpWall = (ms: number) => { wallDelta += ms; };
  const deadlines = join(root, "delivery-deadline");
  const arm = (ms: number) => writeFileSync(deadlines, String(epoch + elapsed + ms));
  arm(1_000);
  const events: Event[] = [];
  const calls: string[][] = [];
  const caps: number[] = [];
  const sleeps: number[] = [];
  const parent = scriptedParent({
    root, cli: "fixture-bb", thread, composer, revision: { notices: concurrent ? "concurrent" : "single" },
    wall: () => epoch + elapsed + wallDelta, clock: () => elapsed,
    sleep: async (ms: number) => { sleeps.push(ms); now(ms); },
    log: (action: string, value: Record<string, unknown>) => events.push({ action, ...value }),
    run: async (_cli: string, args: string[], ms: number) => {
      calls.push(args);
      caps.push(ms);
      assert.ok(responses.length, `Unexpected command ${args.join(" ")}`);
      const next = responses.shift();
      const result = typeof next === "function" ? next({ now, arm, jumpWall }) : next;
      // Model a real command failure through execFile in a separate test.
      return typeof result === "string" ? result : JSON.stringify(result);
    },
  });
  const result = async (message = notice) => {
    await parent.notice(message, matchNotice(message));
    return events.filter(e => e.action === "parent-report").at(-1)!;
  };
  return { deadlines, parent, result, events, calls, caps, sleeps, arm };
}

test("rechecks use the original deadline and exact ID, even after the wall clock or file changes", async t => {
  const f = fixture(t, [({ now, arm, jumpWall }) => {
    now(748);
    arm(9_000);
    jumpWall(2_000);
    return finishing;
  }, successor, history]);
  const report = await f.result();
  assert.equal(report.runId, next);
  assert.equal(report.failure, undefined);
  assert.deepEqual(f.sleeps, [250]);
  assert.deepEqual(f.caps, [1_000, 2, 2]);
  assert.deepEqual(f.calls.slice(0, 2).map(args => args.slice(1, 3)),
    [["advance", current], ["advance", current]]);
});

test("ends at the applicable cutoff and does not issue a recheck at expiry", async t => {
  const f = fixture(t, [finishing]);
  f.arm(70);
  assert.equal((await f.result()).failure, "deadline");
  assert.deepEqual(f.sleeps, [70]);

  const g = fixture(t, [{ ...finishing, settling: { run: current, since: epoch - 599_900 } }]);
  assert.equal((await g.result()).failure, "settlement-window");
  assert.deepEqual(g.sleeps, [100]);

  const missing = fixture(t, []);
  rmSync(missing.deadlines);
  const report = await missing.result();
  assert.equal(report.failure, "deadline");
  assert.equal(report.handoff, handoff);
  assert.deepEqual(missing.calls, []);
});

test("reconciles conflicting concurrent receipts in both orders", async t => {
  for (const reverse of [false, true]) {
    const ordered = (a: Response, b: Response) => reverse ? [b, a] : [a, b];
    const direct = fixture(t, [...ordered(finishing, successor), history], true);
    assert.equal((await direct.result()).runId, next);
    assert.deepEqual(direct.sleeps, []);
    assert.equal(direct.events.filter(e => e.action === "advance-receipt").length, 2);
    assert.equal(direct.events.filter(e => e.action === "parent-report").length, 1);

    const pending = binding(current, null, "dispatching");
    const unbound = fixture(t, ordered(finishing, pending), true);
    assert.equal((await unbound.result()).failure, "pending");
    assert.deepEqual(unbound.sleeps, []);

    const archive = fixture(t, ordered(held, blocker), true);
    const report = await archive.result();
    assert.equal(report.failure, "settlement");
    assert.equal(report.checkoutReleased, false);
    assert.deepEqual(archive.sleeps, []);

    for (const mismatched of [{ predecessor: "loop_fixture_other" },
      { handoffId: "fixture-other-handoff" }, { ownerThreadId: "thr_fixture_other" }]) {
      const ambiguous = fixture(t, [...ordered(finishing, successor), { ...history, execution: { ...history.execution, ...mismatched } }], true);
      assert.equal((await ambiguous.result()).failure, "ambiguous");
      assert.deepEqual(ambiguous.sleeps, []);
    }
  }
});

test("malformed output is captured alongside the sibling and a held archive can release", async t => {
  const malformed = fixture(t, ["{", finishing], true);
  assert.equal((await malformed.result()).failure, "malformed");
  assert.equal(malformed.events.find(e => e.action === "advance-failure")?.failure, "malformed");
  assert.equal(malformed.events.filter(e => e.action === "advance-receipt").length, 1);
  assert.deepEqual(malformed.sleeps, []);

  const archive = fixture(t, [held, closed]);
  const report = await archive.result();
  assert.equal(report.checkoutReleased, true);
  assert.equal(report.failure, undefined);
  assert.equal(archive.calls.length, 2);
});

test("tagged replay uses only its own cutoff and never polls or launches a preview", async t => {
  const revising = { ...successor, phase: "Revise" };
  const f = fixture(t, [finishing, revising, closed]);
  f.arm(-1);
  const control = `LOOP_FIXTURE_INJECTED_NOTICE ${epoch + 2_000} ${notice}`;
  for (const expected of [finishing, revising, closed]) {
    const report = await f.result(control);
    assert.equal(report.injected, true);
    assert.equal(report.runId, expected.runId);
  }
  assert.equal(readFileSync(f.deadlines, "utf8"), String(epoch - 1));
  assert.deepEqual(f.caps, [2_000, 2_000, 2_000]);
  assert.deepEqual(f.sleeps, []);
  assert.ok(f.events.filter(e => e.action === "advance-receipt").every(e => e.injected));

  assert.equal((await f.result(`LOOP_FIXTURE_INJECTED_NOTICE ${notice}`)).failure, "control-deadline");
  assert.equal((await f.result(`LOOP_FIXTURE_INJECTED_NOTICE ${epoch} ${notice}`)).failure, "control-deadline");
  assert.equal(f.calls.length, 3);
});

const owner = (id = decision.id) => "LOOP_FIXTURE_SCOPE_REPLY " + JSON.stringify({
  handoff, runId: current, attempt: receipt.attempt, decision: id,
});
function pending(state: string, request = decision) {
  const bound = binding(current, null, state);
  const target = { ...request, handoff, run: current, attempt: bound.attempt, call: bound.execution.callId,
    required: request.kind === "scope" ? "human" : "parent", origin: "worker", state: "unanswered" };
  return { ...bound, decision: target, decisions: [target], governingDecisions: [request.id],
    execution: { ...bound.execution, acceptance: { result: { destination: "escalate" }, revision: { id: request.id } } } };
}
function answered(waiting: ReturnType<typeof pending>, value: string) {
  const saved = { ...waiting.decision, answer: value, source: waiting.decision.required, state: "answered" };
  return { ...waiting, decision: saved, decisions: [saved] };
}
const answer = "Reuse the existing formatter and preserve both greeting modes.";

test("the scripted composer resolves only a matching receipt and never copies input into command arguments", async t => {
  const opening = "fixture-opening";
  const composer = { receipt: () => ({ handoff, run: current, attempt: receipt.attempt,
    decision: decision.id, receipt: opening }) };
  const waiting = pending("completed");
  for (const [text, ref] of [["  Welcome friend  ", opening], ["HELLO!", opening], ["Welcome", "old-opening"]]) {
    const status = { ...waiting, decisions: [{ ...waiting.decision, presentations: [
      { openings: [{ opening, response: { receipt: ref, text } }] }] }] };
    const resolution = { ...answered(waiting, text).decision, receipt: opening,
      interpretation: "Use the trimmed salutation for --welcome only and preserve both existing modes." };
    const f = fixture(t, [status, { accepted: true }, { ...waiting, decisions: [resolution] }, successor], false, composer);
    await f.parent.submittedAnswer("fixture");
    if (text.startsWith("  ")) {
      assert.deepEqual(f.calls.map(c => c[1]), ["status", "answer", "status", "resume"]);
      assert.deepEqual(f.calls[1].slice(5), ["--receipt", opening, "--interpretation", resolution.interpretation, "--json"]);
      assert.equal(f.calls.flat().includes(text), false);
    } else {
      assert.deepEqual(f.calls.map(c => c[1]), ["status"]);
      assert.equal(f.events.at(-1)?.failure, "owner-stale");
    }
  }
});

test("owner control answers the exact decision once for either Apply execution outcome", async t => {
  for (const state of ["completed", "failed"]) {
    const waiting = { ...pending(state), stopReason: { kind: "failed-call" } };
    const recorded = answered(waiting, answer);
    const afterRevise = "loop_fixture_after_revise";
    const f = fixture(t, [waiting, waiting, { accepted: true }, recorded, successor,
      { ...binding(next, current, "completed"), settling: { run: next, since: epoch }, decision: recorded.decision },
      binding(afterRevise, next, "running"), binding(afterRevise, next, "running")]);
    assert.equal((await f.result()).failure, undefined);
    assert.equal(await f.parent.owner(owner()), undefined);
    assert.equal((await f.result(`OpenSpec Loop Review run ${next} ended (completed).`)).runId, afterRevise);
    assert.deepEqual(f.calls[2].slice(5), ["--source", "human", "--answer", answer, "--json"]);
    assert.deepEqual(f.calls[4].slice(2), [current, "--attempt", receipt.attempt,
      "--decision", decision.id, "--operation", "revise", "--json"]);
    assert.deepEqual(f.sleeps, [250]);
    assert.deepEqual(f.calls.map(args => args[1]),
      ["advance", "status", "answer", "status", "resume", "advance", "advance", "status"]);
    assert.equal(f.events.filter(e => e.action === "owner-decision-answered").length, 1);
  }
});

test("stale owner control and a refused resume end without repeating any action", async t => {
  const waiting = pending("completed", { ...decision, id: "fixture-second-decision" });
  const recorded = answered(waiting, answer);
  const f = fixture(t, [waiting, waiting, { accepted: true }, recorded, recorded, recorded]);
  await f.parent.owner(owner());
  await f.parent.owner(owner(waiting.decision.id));
  await f.parent.owner(owner(waiting.decision.id));
  assert.deepEqual(f.events.filter(e => e.action === "owner-failure").map(e =>
    [e.runId, e.failure, e.answerRecorded]), [
    [current, "owner-stale", false], [current, "resume-refused", true], [current, "owner-stale", false],
  ]);
  assert.equal(f.events.filter(e => e.action === "owner-decision-answered").length, 1);
  assert.equal(f.calls.filter(args => args[1] === "resume").length, 1);
});

test("owner distinguishes a lost acknowledgement from expiry before dispatch", async t => {
  const waiting = pending("completed");
  const lost = fixture(t, [waiting, "{", waiting]);
  await lost.parent.owner(owner());
  await lost.parent.owner(owner());
  assert.equal(lost.events[0].answerRecorded, "unavailable");
  assert.equal(lost.events[1].failure, "owner-stale");
  assert.deepEqual(lost.calls.map(args => args[1]), ["status", "answer", "status"]);

  const expired = fixture(t, [({ now }) => { now(1_000); return waiting; }]);
  await expired.parent.owner(owner());
  const report = expired.events[0];
  assert.equal(report.failure, "deadline");
  assert.equal(report.answerRecorded, false);
  assert.deepEqual(expired.calls.map(args => args[1]), ["status"]);
});

test("only a genuine settled routine request gets one silent parent resolution", async t => {
  const waiting = pending("failed", { ...decision, kind: "routine" });
  const held = { ...waiting, settling: finishing.settling };
  const expected = "Add the missing test for the approved greeting modes without changing their behavior.";
  const f = fixture(t, [waiting, held, waiting, waiting, { accepted: true }, answered(waiting, expected), successor]);
  await f.result(`LOOP_FIXTURE_INJECTED_NOTICE ${epoch + 2_000} ${notice}`);
  assert.equal(f.calls.length, 1);
  assert.equal(await f.parent.notice(notice, matchNotice(notice)), undefined);
  assert.deepEqual(f.sleeps, [250]);
  assert.deepEqual(f.calls.map(args => args[1]), ["advance", "advance", "advance", "status", "answer", "status", "resume"]);
  assert.deepEqual(f.calls[4].slice(5), ["--source", "parent", "--answer", expected, "--json"]);
  assert.deepEqual(f.calls[6].slice(2), [current, "--attempt", receipt.attempt,
    "--decision", decision.id, "--operation", "revise", "--json"]);
  assert.equal(f.events.filter(e => e.action === "parent-decision-answered").length, 1);
});

test("routine resolution refuses changed authority, incomplete decision sets and lost answers", async t => {
  const waiting = pending("completed", { ...decision, kind: "routine" });
  for (const status of [{ ...waiting, governingDecisions: [decision.id, "drift"] },
    { ...waiting, decisions: [{ ...waiting.decision, required: "human" }] },
    { ...waiting, decisions: [{ ...waiting.decision, call: "different" }] }]) {
    const f = fixture(t, [waiting, status]);
    await f.result();
    assert.deepEqual(f.calls.map(args => args[1]), ["advance", "status"]);
    assert.equal(f.events.at(-1)?.failure, "owner-stale");
  }
  const f = fixture(t, [waiting, waiting, "{", waiting, waiting]);
  await f.result();
  await f.result();
  assert.equal(f.calls.filter(args => args[1] === "answer").length, 1);
  assert.equal(f.calls.filter(args => args[1] === "resume").length, 0);
});

async function replay(t: TestContext, scenario: string, marked = true) {
  const ownerTimeout = scenario === "owner-timeout";
  const root = mkdtempSync(join(tmpdir(), "loop-scripted-acp-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "owner"), thread);
  writeFileSync(join(root, "submission.json"), JSON.stringify(receipt));
  if (marked) writeFileSync(join(root, "scripted-delivery"), "");
  if (scenario.startsWith("siblings") || ownerTimeout)
    writeFileSync(join(root, "revision-config.json"), JSON.stringify({ notices: "concurrent", cliMode: "text" }));
  const cli = join(root, "fixture-bb");
  writeFileSync(cli, `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const root = process.env.LOOP_FIXTURE_ROOT;
const scenario = process.env.LOOP_TEST_SCENARIO;
fs.appendFileSync(path.join(root, "calls.jsonl"), JSON.stringify({ args, pid: process.pid }) + "\\n");
if (args[1] === "status") {
  console.log(args[2] === ${JSON.stringify(next)} ? ${JSON.stringify(JSON.stringify(history))} : ${JSON.stringify(JSON.stringify(pending("completed")))});
} else if (scenario === "owner-timeout" && args[1] === "answer") {
  fs.writeFileSync(path.join(root, "saved-answer"), args[args.indexOf("--answer") + 1]);
  setTimeout(() => {}, 5_000);
} else if (scenario === "hung") {
  process.on("SIGTERM", () => {});
  setTimeout(() => {}, 5_000);
} else {
  let first = false;
  try {
    fs.closeSync(fs.openSync(path.join(root, "first"), "wx"));
    first = true;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  if (scenario.startsWith("siblings")) {
    if (first === (scenario === "siblings-failure-first")) process.exitCode = 1;
    else console.log(${JSON.stringify(JSON.stringify(successor))});
  } else if (scenario === "second-fails") {
    if (first) console.log(JSON.stringify({ ...${JSON.stringify(finishing)}, settling: {
      run: ${JSON.stringify(current)}, since: Date.now()
    }}));
    else process.exitCode = 1;
  } else {
    console.log(${JSON.stringify(JSON.stringify(successor))});
  }
}
`, { mode: 0o755 });
  if (marked) writeFileSync(join(root, "delivery-deadline"), String(Date.now() + (scenario === "hung" || ownerTimeout ? 1_000 : 5_000)));
  const agent = fileURLToPath(new URL("./fixtures/agent.mjs", import.meta.url));
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = execFile(process.execPath, [agent], {
      env: { ...process.env, BB_CLI: cli, BB_THREAD_ID: thread, LOOP_FIXTURE_ROOT: root, LOOP_TEST_SCENARIO: scenario },
      timeout: 7_000,
      killSignal: "SIGKILL",
    }, (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin!.end(JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "session/prompt", params: {
        sessionId: "fixture-session", prompt: [{ type: "text", text: ownerTimeout ? owner() : notice }],
      },
    }) + "\n");
  });
  const lines = <T>(name: string): T[] => {
    const path = join(root, name);
    return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
  };
  const events = lines<Event>("events.jsonl");
  assert.match(stdout, /end_turn/);
  if (scenario.startsWith("siblings")) assert.doesNotMatch(stdout, /agent_message_chunk/);
  const action = ownerTimeout ? "owner-failure" : marked ? "parent-report" : "loop-review-notice";
  assert.equal(events.filter(e => e.action === action).length, 1);
  return { events, report: events.find(e => e.action === action)!, root,
    calls: lines<{ args: string[]; pid: number }>("calls.jsonl") };
}

test("a real answer CLI can save the answer and hang before acknowledging it", async t => {
  const result = await replay(t, "owner-timeout");
  assert.equal(readFileSync(join(result.root, "saved-answer"), "utf8"), answer);
  assert.equal(result.report.failure, "deadline");
  assert.equal(result.report.answerRecorded, "unavailable");
  assert.deepEqual(result.calls.map(call => call.args[1]), ["status", "answer"]);
  assert.throws(() => process.kill(result.calls[1].pid, 0), { code: "ESRCH" });
});

test("a real hung CLI is killed, reaped and never resent", async t => {
  const result = await replay(t, "hung");
  assert.equal(result.report.failure, "deadline");
  assert.equal(result.report.handoff, handoff);
  assert.equal(result.events.find(e => e.action === "advance-failure")?.uncertain, true);
  assert.equal(result.calls.length, 1);
  assert.throws(() => process.kill(result.calls[0].pid, 0), { code: "ESRCH" });
});

test("retains a real nonzero sibling exit when exact attempt status proves the successor", async t => {
  for (const order of ["siblings-failure-first", "siblings-receipt-first"]) {
    const result = await replay(t, order);
    assert.equal(result.report.failure, undefined);
    assert.equal(result.report.runId, next);
    assert.equal(result.events.find(e => e.action === "advance-failure")?.failure, "command");
    assert.equal(result.events.find(e => e.action === "advance-receipt")?.injected, false);
    assert.deepEqual(result.calls.slice(0, 2).map(c => c.args), [
      ["openspec-loop", "advance", current], ["openspec-loop", "advance", current],
    ]);
    assert.equal(result.calls.at(-1)?.args[1], "status");
  }
});

test("a real nonzero exit during the second settlement check ends handling", async t => {
  const result = await replay(t, "second-fails");
  assert.equal(result.report.failure, "command");
  assert.equal(result.report.runId, current);
  assert.equal(result.calls.length, 2);
  assert.ok(result.calls.every(call => call.args[2] === current));
});

test("an unmarked ACP parent reports its exact Review completion without advancing", async t => {
  const result = await replay(t, "unmarked", false);
  assert.equal(result.report.runId, current);
  assert.deepEqual(result.calls.map(call => call.args[1]), ["status"]);
});

test("admission emits only the winning delivery line even when replay also saw attachment", () => {
  const replay = { ...successor, phase: "Review", execution: { ...successor.execution, workerId: "thr_fixture_child" } };
  const previewDirective = `::openspec-loop-preview{handoff="${handoff}"}`;
  const winner = { ...replay, previewDirective };
  for (const pair of [[replay, winner], [winner, replay]]) {
    const { launch, reply } = admission(pair, () => {});
    assert.equal(launch, winner);
    assert.deepEqual(reply.split("\n").filter((line: string) => line.includes("::")), [previewDirective]);
  }
  for (const state of ["held", "rejected"]) {
    const { reply } = admission([{ ...winner, execution: { state, diagnostic: "Fixture diagnostic" } }], () => {});
    assert.match(reply, /Checkout held. Fixture diagnostic/);
    assert.doesNotMatch(reply, /Expect a BB completion notice/);
    assert.equal(reply.split("\n").at(-1), previewDirective);
  }
  for (const pair of [[winner, winner], [replay, replay], [{ ...winner, previewDirective: "wrong" }, replay]])
    assert.throws(() => admission(pair, () => {}), /one delivery directive/);
});

test("quiet successors and injected duplicates keep exact reports outside chat", async t => {
  const f = fixture(t, [finishing, successor, history, closed, closed]);
  const respond = (message: string) => f.parent.notice(message, matchNotice(message));
  assert.equal(await respond(notice), undefined);
  const control = `LOOP_FIXTURE_INJECTED_NOTICE ${epoch + 2_000} ${notice}`;
  assert.equal(await respond(control), undefined);
  assert.equal(await respond(notice), "Archive confirmed. Checkout released.");
  assert.deepEqual(f.events.filter(e => e.action === "parent-report").map(e =>
    [e.notification, e.runId, e.injected, !!e.replyDigest]), [
    [current, next, false, false], [current, current, true, false], [current, current, false, true],
  ]);
  assert.deepEqual(f.calls.filter(args => args[1] === "advance").map(args => args[2]),
    [current, current, current, current]);
});

test("scripted revisits exercise real greeting assertions and preserve checked tasks", async t => {
  // @ts-expect-error The ACP fixture is standalone Node JavaScript.
  const { revisit } = await import("./fixtures/revisit.mjs");
  for (const [variant, expected] of Object.entries({
    combined: ["iterate", "next", "next", "escalate", "next", "next", "next", "iterate", "next", "clean"],
    verify: ["next", "next", "escalate", "next", "next", "next", "clean"],
    composer: ["next", "next", "escalate", "next", "next", "next", "clean"],
    twice: ["next", "next", "iterate", "next", "iterate", "next", "clean"],
    unchanged: ["next", "next", "iterate", "next", "iterate"],
    clean: ["next", "next", "iterate", "next", "clean"],
    eighth: ["next", "next", "iterate", "escalate", "next", "next", ...Array(7).fill(["next", "iterate"]).flat()],
  })) {
    const dir = mkdtempSync(join(tmpdir(), "loop-greeting-check-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const composer = variant === "composer";
    cpSync(new URL("./fixtures/greeting/openspec/changes/show-greeting", import.meta.url), dir, { recursive: true });
    const accepted: object[] = [];
    const answers: object[] = [];
    const rechecks: Record<string, { verdict: string }> = {};
    const events: Event[] = [];
    const log = (action: string, value: Event) => events.push({ ...value, action });
    let stage = "Review";
    for (const destination of expected) {
      const call = stage + accepted.length;
      const submitted = revisit(composer ? "verify" : variant, stage, call, dir,
        { workspace: { changeDir: dir }, evidence: {}, accepted, answers, rechecks }, log, composer);
      if (destination === "clean") {
        assert.equal(submitted, undefined, variant);
        continue;
      }
      const { result, decision } = submitted;
      assert.equal(result.destination, destination, variant);
      accepted.push({ phase: stage, call, result });
      if (result.findings.length) rechecks[stage] = { verdict: call };
      else if (destination === "next") delete rechecks[stage];
      if (decision) {
        assert.equal(decision.kind, composer || variant === "eighth" ? "scope" : "routine");
        answers.push(composer ? { ...decision, answer: "  Greetings friend  " } : decision);
        stage = "Revise";
      } else if (stage === "Review") stage = destination === "iterate" ? "Revise" : "Apply";
      else if (stage === "Revise") stage = "Review";
      else stage = stage === "Apply" ? "Verify" : "Apply";
    }
    const failures = events.filter(e => e.action === "assertion-failed");
    assert.equal(failures.length, variant === "eighth" ? 8 : ["twice", "unchanged"].includes(variant) ? 2 : 1);
    assert.ok(failures.every(e => e.allChecked));
    if (composer) {
      assert.ok(readFileSync(join(dir, "specs/greeting/spec.md"), "utf8").includes("Greetings friend, Ada!"));
      assert.ok(events.some(e => e.command === "greet.mjs --welcome Ada" && e.status === 0));
    }
    if (variant === "verify") assert.equal((failures[0].findings as unknown[]).length, 2);
    if (variant === "twice") assert.notDeepEqual(failures[0].findings, failures[1].findings);
    if (variant === "unchanged") assert.deepEqual(failures[0].findings, failures[1].findings);
  }
});

test("a workerless delegated notice reads only exact owner status and reports a hold", async t => {
  const message = `OpenSpec Loop Apply run ${next} has no verified worker. Checkout held. Inspect the attempt.`;
  const status = { ...successor, phase: "Apply", checkoutReleased: false, execution: { ...successor.execution,
    current: true, phase: "Apply", trigger: "delegated", state: "held", active: false, continuePhases: true } };
  const f = fixture(t, [status]);
  const reply = await f.parent.hold(message);
  assert.deepEqual(f.calls, [["openspec-loop", "status", next, "--json"]]);
  assert.match(reply, /Checkout held/);
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].action, "parent-report");
  assert.equal(f.events[0].failure, "launch-held");
  assert.equal(f.events[0].notification, next);
  assert.equal(f.events[0].attempt, status.attempt);
  const stale = fixture(t, [{ ...status, execution: { ...status.execution, current: false } }]);
  assert.equal(await stale.parent.hold(message), undefined);
  assert.equal(stale.events.length, 0);
  assert.equal(stale.calls.length, 1);
});
