// Deterministic ACP fixture. It runs only in the disposable BB project created
// by the integration tests and uses the same bb commands as the packaged skill.
import { decisionTool } from "./decision-tool.mjs";
import { greetingCommand, revisit } from "./revisit.mjs";
import { admission, scriptedParent } from "./scripted-parent.mjs";
import { readInstalledSkill } from "./read-installed-skill.mjs";
import { createInterface } from "node:readline";
import { appendFileSync, cpSync, existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { execFile, execFileSync, spawn } from "node:child_process";
import { setTimeout } from "node:timers/promises";
// ACP input keeps the fixture alive while connected. Polling a fixture hold
// must not keep the worker alive after its peer closes the connection.
const delay = (ms) => setTimeout(ms, undefined, { ref: false });
const root = process.env.LOOP_FIXTURE_ROOT;
const revisionConfigPath = join(root, "revision-config.json");
const revisionConfig = existsSync(revisionConfigPath) ? JSON.parse(readFileSync(revisionConfigPath, "utf8")) : undefined;
const lostRevisionResponse = Symbol("lost accepted revision response");
const configOptions = [{
  id: "reasoning", name: "Reasoning", category: "thought_level", type: "select",
  currentValue: "medium", options: [{ value: "medium", name: "Medium" }],
}];
const trace = (entry) => appendFileSync(join(root, "events.jsonl"), JSON.stringify(entry) + "\n");
// A bounded pause. The driver releases it by removing the marker and fails if it never does.
async function hold(name, limit = 120_000) {
  const end = Date.now() + limit;
  while (existsSync(join(root, name))) {
    if (Date.now() >= end) throw Error("Fixture pause " + name + " was never released");
    await delay(100);
  }
}
const send = (v) => {
  process.stdout.write(JSON.stringify(v) + "\n");
};
const permissionReplies = new Map();
const text = (v) => ({ type: "text", text: v });
const run = (args) =>
  execFileSync(process.env.BB_CLI || "bb", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const bb = (...args) => JSON.parse(run([...args, "--json"]));
const id = randomUUID();
let checkout;
let guidanceInSession = false;
const guidanceControl = () => {
  const path = join(root, "brief-guidance-control.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
};
function log(message, extra = {}) {
  trace({ thread: process.env.BB_THREAD_ID, action: message, ...extra });
}
const composer = revisionConfig?.decision && decisionTool(revisionConfig.decision, log,
  handoff => bb("openspec-loop", "status", handoff),
  () => Number(readFileSync(join(root, "delivery-deadline"), "utf8")));
const delivery = existsSync(join(root, "scripted-delivery")) && scriptedParent({
  composer, root, cli: process.env.BB_CLI || "bb", thread: process.env.BB_THREAD_ID, log,
  revision: existsSync(join(root, "overlap-advance")) ? { notices: "review-pair" } : revisionConfig,
});
async function turn(prompt, update, sessionId) {
  const message = prompt.map((p) => p.text || p.resource?.text || "").join("\n");
  if (message.includes("COEXIST_WORKER")) {
    log("coexist-worker");
    while (existsSync(join(root, "pause-ordinary"))) await delay(250);
    return "Complete";
  }
  if (message.includes("COEXIST_RECEIPT")) return readFileSync(join(root, "ordinary"), "utf8");
  const guidance = guidanceControl();
  if (guidance && message.includes(guidance.brief)) {
    log("guidance-observed", { role: "parent", instructionsPresent: guidanceInSession || message.includes(guidance.marker),
      receivedNaturalBrief: true, transport: guidanceInSession ? "session" : "prompt" });
    return "Guidance transport observed by deterministic fixture.";
  }
  const match = /^Assignment (\{[^\n]+\})$/m.exec(message);
  if (!match) {
    if (message.includes("LOOP_FIXTURE_START")) {
      const invoke = delivery ? delivery.startup() : bb;
      const own = (await invoke("skill", "list")).skills.find((s) => s.name === "openspec-loop");
      const skill = (await invoke("skill", "show", own.id)).content;
      if (!skill.includes("bb openspec-loop start"))
        throw Error("Parent skill is missing the registered entry point.");
      if (!["previewDirective", "completion notice", "bb openspec-loop advance <completed-run-id> --json",
        "End the turn after the receipt by default", "follow it through",
        "give one current progress report and end the turn", "explicitly asks for ongoing updates in chat",
        "send the first report as a user-visible assistant message before calling a wait tool",
        "When a status read shows a phase the owner asked to hear about, your next action is to send that report as a user-visible assistant message"].every(rule => skill.includes(rule)))
        throw Error("Parent skill is missing the completion follow-up instructions.");
      if (!["checkoutReleased", "execution.callId", "execution.workerId", "execution.completion.error", "execution.completion.providerCause", "failedDispatch", "background-tasks list"].every(field => skill.includes(field)))
        throw Error("Parent skill is missing the Loop reporting instructions.");
      if (!["Verify-only owner action", "--verify-only"].every(field => skill.includes(field)))
        throw Error("Parent skill is missing the Verify-only instructions.");
      if (!["advance <completed-run-id>", "three-destination"].some(rule => skill.includes(rule)))
        throw Error("Parent skill is missing Loop-owned transition instructions.");
      log("parent-opened", { source: own.filePath });
      writeFileSync(join(root, "owner"), process.env.BB_THREAD_ID);
      if (existsSync(join(root, "brief-control.json"))) {
        const brief = JSON.parse(readFileSync(join(root, "brief-control.json"), "utf8")).brief;
        const preparation = await invoke("openspec-loop", "prepare", "show-greeting", "--brief", brief);
        if (!preparation.preparation || preparation.owner !== process.env.BB_THREAD_ID)
          throw Error("Missing parent preparation claim");
        log("scripted-parent-prepared", { id: preparation.id });
        // Explicit deterministic control, never used in native evidence.
        cpSync(new URL("./greeting/openspec/changes/show-greeting", import.meta.url),
          join(checkout, "openspec/changes/show-greeting"), { recursive: true });
        writeFileSync(join(checkout, "openspec/changes/show-greeting/tasks.md"),
          "- [ ] Implement the JSON flag using the formatter\n- [ ] Test plain and JSON output\n- [ ] Check compatibility\n");
        const delta = join(checkout, "openspec/changes/show-greeting/specs/greeting/spec.md");
        writeFileSync(delta, readFileSync(delta, "utf8").replaceAll("JSON greeting", "Structured greeting output"));
        log("scripted-parent-planned");
      }
      if (existsSync(join(root, "drop-admission-reply"))) {
        // Discard the real CLI response before the fixture can read any part of it.
        execFileSync(process.env.BB_CLI || "bb", ["openspec-loop", "start", "show-greeting", "--json"],
          { stdio: "ignore", timeout: 55_000 });
        log("admission-reply-dropped");
        return;
      }
      // One named and one bare start: the bare form resolves the only active change and must replay the named one.
      const grant = existsSync(join(root, "grant-continuation")) ? ["--continue-phases"] : [];
      if (grant.length && !skill.includes(grant[0])) throw Error("Missing delegated start guidance");
      const prepare = delivery ? (...name) => invoke("openspec-loop", "start", ...name, ...grant) : (...name) =>
        new Promise((resolve, reject) =>
          execFile(
            process.env.BB_CLI || "bb",
            ["openspec-loop", "start", ...name, "--json"],
            (e, stdout, stderr) => (e ? reject(Error(stderr || e.message)) : resolve(JSON.parse(stdout))),
          ),
        );
      const starts = [prepare("show-greeting")];
      if (!existsSync(join(root, "review-only")))
        starts.push(existsSync(join(root, "brief-control.json")) ? prepare("show-greeting") : prepare());
      const submissions = delivery ? (await Promise.allSettled(starts)).map(result => {
        if (result.status === "rejected") throw result.reason;
        return result.value;
      }) : await Promise.all(starts);
      const { launch, reply } = admission(submissions, log);
      writeFileSync(join(root, "submission.json"), JSON.stringify(launch));
      return reply;
    }
    if (
      !existsSync(join(root, "owner")) ||
      readFileSync(join(root, "owner"), "utf8") !== process.env.BB_THREAD_ID
    )
      return "ready";
    if (composer && composer.accepts(message)) return delivery.submittedAnswer(message);
    if (revisionConfig && message.includes("LOOP_FIXTURE_SCOPE_REPLY")) {
      if (delivery) return delivery.owner(message);
      const { handoff } = JSON.parse(readFileSync(join(root, "submission.json"), "utf8"));
      const status = bb("openspec-loop", "status", handoff);
      if (status.decision?.kind !== "scope" || !status.decision.planRevision || status.decision.answer)
        throw Error("No unanswered plan revision decision");
      const answer = status.latest?.phase === "Review"
        ? "Restore the plain-text acceptance criterion and retain the JSON addition."
        : revisionConfig.scope === "beyond"
          ? "Draft the JSON-only proposal for independent scope review. Do not authorize implementation."
          : "Reuse the existing formatter and preserve both greeting modes.";
      bb("openspec-loop", "answer", handoff, status.attempt, status.decision.id, "--source", "human", "--answer", answer);
      const answered = bb("openspec-loop", "status", handoff);
      if (answered.runId !== status.runId || answered.decision?.id !== status.decision.id ||
          answered.decision.answer !== answer)
        throw Error("Expected an answered decision on the same Loop attempt before resume");
      log("owner-decision-answered", { decision: status.decision.id, runId: status.runId });
      log("resume-receipt", { handoff, receipt: bb("openspec-loop", "resume", status.runId,
        "--attempt", status.attempt, "--decision", status.decision.id, "--operation", "revise") });
      return;
    }
    if (message.includes("LOOP_FIXTURE_RESUME")) {
      const { handoff } = JSON.parse(readFileSync(join(root, "submission.json"), "utf8"));
      const receipt = bb("openspec-loop", "resume", handoff);
      log("resume-receipt", { handoff, receipt });
      return;
    }
    const oneOff = message.includes("How’s it going?");
    if (oneOff || message.includes("Send ongoing updates in chat while the run is active.")) {
      const { handoff } = JSON.parse(readFileSync(join(root, "submission.json"), "utf8"));
      const progress = () => bb("openspec-loop", "status", handoff);
      const report = ({ runId, execution, phase }) => `Loop ${runId} is ${execution.state} (${phase}).`;
      let status = progress();
      if (oneOff) return report(status);
      let previous;
      while (status.execution?.active) {
        const current = report(status);
        if (current !== previous) {
          update({ sessionUpdate: "agent_message_chunk", content: text(current + "\n") });
          previous = current;
        }
        await delay(250);
        status = progress();
      }
      return report(status);
    }
    if (delivery && message.includes("has no verified worker.")) return delivery.hold(message);
    const loopNotice = /OpenSpec Loop (Review|Revise|Apply|Verify|Archive) run (loop_[\w-]+) ended \(\w+\)\./.exec(message);
    if (loopNotice) {
      if (delivery) return delivery.notice(message, loopNotice);
      const [, phase, runId] = loopNotice;
      if (existsSync(join(root, "direct-delivery"))) {
        // Force the driver to perform the explicit Archive observation in the interruption controls.
        let receipt;
        if (phase !== "Archive" || !existsSync(join(root, "defer-archive-inspection"))) {
          receipt = bb("openspec-loop", "advance", runId);
        }
        log("loop-phase-notice", { phase, runId, successor: receipt?.runId, receipt });
        return;
      }
      // A passive parent observes the notice and issues no Loop command until the driver releases it.
      if (existsSync(join(root, "hold-notice"))) {
        await hold("delay-notice"); // Optional barrier: BB acknowledges the tell before this turn runs.
        log("notice-held", { runId });
        await hold("hold-notice");
      }
      const status = bb("openspec-loop", "status", runId);
      log("loop-review-notice", { runId, state: status.execution?.state, accepted: !!status.execution?.acceptance });
      return;
    }
    return "ready";
  }
  const args = JSON.parse(match[1]);
  const stage = message
    .split("\n")
    .find((line) =>
      ["Apply", "Review", "Revise", "Verify", "Archive"].some(
        (stage) => line === stage + " " + args.change,
      ),
    )
    .split(" ")[0];
  const runId = /run (loop_[\w-]+)/.exec(message)?.[1];
  const data = { handoff: args.handoff, attempt: args.attempt, phase: stage };
  const phase = (action, more = {}) =>
    bb("openspec-loop", "phase", JSON.stringify({ ...data, action, ...more }));
  if (composer) await composer.worker();
  let clearance;
  let waitingOn;
  const waiting = (kind, reason) => {
    if (waitingOn?.kind !== kind || waitingOn.reason !== reason)
      log("waiting", { stage, runId, kind, reason });
    waitingOn = { kind, reason };
  };
  for (let i = 0; i < 45; i++) {
    try {
      clearance = phase("begin");
    } catch (e) {
      waiting("gate-error", (String(e.stderr ?? "").trim() || String(e.message)).slice(0, 600));
      const acceptedRevision = join(root, "accepted-revision");
      if (revisionConfig && stage === "Apply" && existsSync(acceptedRevision) &&
          readFileSync(acceptedRevision, "utf8") === args.attempt &&
          /Owner decision or independent plan review pending|No clearance|Only an explicit owner resume after settlement/.test(String(e.stderr))) {
        log("revision-retry-denied", { runId, stage });
        return "Apply clearance refused by Loop.";
      }
      if (i === 44) throw e;
      await delay(250);
      continue;
    }
    // A pending begin grants nothing yet: wait read-only and ask again.
    if (!clearance?.pending) break;
    waiting("pending", clearance.reason);
    if (i === 44) throw new Error("Begin stayed pending: " + clearance.reason);
    await delay(250);
  }
  log("cleared", { stage, runId, nextAction: clearance.nextAction });
  if (stage === "Review" && existsSync(join(root, "hold-later-review"))) {
    while (existsSync(join(root, "hold-later-review"))) await delay(100);
    return "Later review control ended.";
  }
  if (stage === "Review" && guidance) {
    log("guidance-observed", { role: "phase-worker", runId,
      instructionsPresent: guidanceInSession || message.includes(guidance.marker) });
  }
  if (stage === "Review" && existsSync(join(root, "same-call-validation"))) {
    const corrected = { reason: "Fixture validated the plan.", checks: [], findings: [] };
    const callId = /· call ([\w-]+)\]/.exec(message)?.[1];
    try {
      phase("result", { result: { ...corrected, destination: "invalid-fixture-destination" } });
      throw Error("Invalid phase result was accepted");
    } catch (error) {
      if (!String(error.stderr).includes("destination")) throw error;
      log("same-call-validation-rejected", { runId, callId });
    }
    const result = issuedResult(phase("result", { result: { ...corrected, destination: "next" } }));
    log("same-call-validation-accepted", { runId, callId });
    return { phaseResult: result, stage, runId };
  }
  const { workspace } = clearance;
  async function permissionProbe(marker) {
    unlinkSync(join(root, marker));
    const id = "fixture-permission";
    const toolCall = { toolCallId: id, title: "Fixture permission check", kind: "execute" };
    update({ sessionUpdate: "tool_call", ...toolCall, status: "pending" });
    const reply = new Promise(resolve => permissionReplies.set(id, resolve));
    send({ jsonrpc: "2.0", id, method: "session/request_permission", params: {
      sessionId, toolCall,
      options: [
        { optionId: "allow", name: "Allow", kind: "allow_once" },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ],
    } });
    log("permission-response", { runId, response: await reply });
    update({ sessionUpdate: "tool_call_update", ...toolCall, status: "failed",
      content: [{ type: "content", content: text("Denied before execution") }] });
  }
  if (stage === "Review" && existsSync(join(root, "permission-probe")))
    await permissionProbe("permission-probe");
  if (stage === "Review" && existsSync(join(root, "pause-first"))) {
    log("paused", { runId, name: "pause-first" });
    await hold("pause-first");
  }
  if (stage === "Review" && args.change === "reuse-checkout" && existsSync(join(root, "block-reuse")))
    { const reuse = phase("result", { result: {
      destination: "escalate", reason: "Reuse fixture blocked Review", checks: [], findings: [] } });
      return { phaseResult: issuedResult(reuse), stage, runId }; }
  let evidence = stage + " complete";
  if (clearance.skill) {
    const expected = clearance.skill;
    const read = readInstalledSkill(stage, expected, (action, input) =>
      action === "opened" ? phase(action, input) : phase("result", {
        result: { destination: "escalate", reason: input.result.evidence, checks: [], findings: [] },
      }));
    if (read.blocked) {
      return { phaseResult: issuedResult(read.blocked), stage, runId };
    }
    const content = read.bytes;
    log("opened", { stage, path: expected.path });
    const instruction = /^Record the evidence word (\S+)\.$/m.exec(content.toString());
    // The accepted evidence record can carry an earlier worker's word, so check the instruction sentence.
    if (!instruction || message.includes(instruction[0]))
      throw Error("Expected an instruction only in the installed skill.");
    evidence = instruction[1];
  }
  const preparedReview = join(root, "prepared-review.json");
  if (existsSync(preparedReview))
    return preparedPhase(JSON.parse(readFileSync(preparedReview, "utf8")), stage, runId, clearance, phase);
  if (existsSync(join(root, "check-assignment-delivery"))) {
    const accepted = new Map(clearance.accepted.map(entry => [entry.acceptanceId ?? entry.call, entry]));
    if (accepted.size !== clearance.accepted.length)
      throw Error("Begin returned duplicate acceptance references.");
    for (const [phase, reference] of Object.entries(clearance.evidence)) {
      if (accepted.get(reference)?.phase !== phase)
        throw Error("Begin did not include the accepted verdict for " + phase + ".");
    }
    const testPreparation = [
      "select and verify the repository-declared runtime",
      "required dependencies are usable in the actual test environment",
      "focused regression, direct reproduction, or targeted packaged case before starting an expensive test matrix",
    ];
    const expected = {
      Review: [
        "Independently check the entire plan against the applicable canonical requirements and scenarios",
        "begin clearance for strict validation and isolated native archive",
        "Run any agreed additional check",
        "Return destination next with zero findings when the plan is acceptable",
      ],
      Apply: testPreparation,
      Verify: [
        ...testPreparation,
        "report all actionable failures already established by that check together",
        "expected correction for each finding",
        "Submit promptly once your commands settle",
        "return escalate and identify the prerequisite and affected checks",
        "run all agreed final checks on the final candidate",
      ],
    }[stage];
    if (expected) {
      for (const instruction of expected) {
        if (!message.includes(instruction)) throw Error(stage + " assignment is missing: " + instruction);
      }
      log("assignment-checked", { stage, runId });
    }
  }
  if (stage === "Revise" && existsSync(join(root, "record-revise-answers")))
    log("revise-answers", { stage, runId, answers: clearance.answers.map(({ id, answer, source, operation }) =>
      ({ id, answer, source, operation })) });
  if (revisionConfig?.variant && stage !== "Archive") {
    if (stage === "Apply" && clearance.rechecks.Verify) {
      log("repair-ready", { runId });
      while (existsSync(join(root, "hold-first-repair"))) await delay(50);
    }
    const input = revisit(revisionConfig.variant, stage, runId, checkout, clearance, log, !!composer);
    if (input) {
      const result = issuedResult(phase("result", input));
      if (stage === "Apply" && input.decision) {
        writeFileSync(join(root, "accepted-revision"), args.attempt);
        log("accepted-revision", { runId, destination: "escalate", planRevision: true });
        if (revisionConfig.delivery === "lost") return lostRevisionResponse;
      }
      return { phaseResult: result, stage, runId };
    }
  } else if (revisionConfig && stage === "Apply" && !existsSync(join(root, "accepted-revision"))) {
    const beyond = revisionConfig.scope === "beyond";
    issuedResult(phase("result", {
      result: { destination: "escalate", reason: beyond ? "Propose removing plain-text compatibility." :
        "Reuse the existing greeting formatter.", findings: [], checks: [] },
      decision: { question: beyond ? "May we draft a JSON-only proposal for independent review?" : "Reuse the existing formatter?",
        evidence: beyond ? "This changes the approved plain greeting criterion." : "Both output contracts remain unchanged.",
        consequence: "Revise the plan and independently review its scope.", kind: "scope", planRevision: true },
    }));
    writeFileSync(join(root, "accepted-revision"), args.attempt);
    log("accepted-revision", { runId, destination: "escalate", planRevision: true });
    // The driver can deliver an early duplicate while Loop is still waiting for the worker to finish.
    while (existsSync(join(root, "hold-revision-response"))) await delay(50);
    return revisionConfig.delivery === "lost" ? lostRevisionResponse : "Plan revision requested.";
  }
  if (revisionConfig && stage === "Revise") {
    while (existsSync(join(root, "hold-first-revise"))) await delay(50);
    const file = join(workspace.changeDir, "tasks.md");
    const task = "- [ ] Reuse the existing greeting formatter for both output modes";
    const tasks = readFileSync(file, "utf8");
    if (!tasks.includes(task)) appendFileSync(file, "\n" + task + "\n");
    if (revisionConfig.scope === "beyond") {
      const delta = join(workspace.changeDir, "specs/greeting/spec.md");
      const backup = join(root, "approved-greeting-delta");
      if (!existsSync(backup)) {
        writeFileSync(backup, readFileSync(delta));
        appendFileSync(delta, "\n## REMOVED Requirements\n\n### Requirement: Plain greeting\n**Reason**: Switch to JSON only.\n**Migration**: Use JSON output.\n");
      } else writeFileSync(delta, readFileSync(backup));
    }
    issuedResult(phase("result", { result: { destination: "next", reason: "Revised the greeting plan.", checks: [], findings: [] } }));
    log("plan-revised", { runId });
    return "Greeting plan revised.";
  }
  if (stage === "Apply") {
    if (existsSync(join(root, "close-apply"))) {
      writeFileSync(join(checkout, "partial.txt"), "Partial authentication edits\n");
      const blockedResponse = phase("result", {
        result: {destination: "escalate", reason: "Authentication design pending", checks: [], findings: []},
        decision: {question: "Which authentication method?", evidence, consequence: "Select an implementation.", kind: "scope", planRevision: false},
      });
      return { phaseResult: issuedResult(blockedResponse), stage, runId };
    }
    const file = join(workspace.changeDir, "tasks.md");
    const driftFlag = join(root, "apply-drift");
    if (existsSync(driftFlag)) {
      unlinkSync(driftFlag);
      writeFileSync(join(root, "reviewed-tasks"), readFileSync(file));
      writeFileSync(file, "- [ ] Implement a different greeting\n");
      const response = phase("result", { result: { destination: "next", reason: evidence, checks: [], findings: [] } });
      return { phaseResult: issuedResult(response), stage, runId };
    }
    const routine = join(root, "request-routine-revision");
    if (existsSync(routine)) {
      unlinkSync(routine);
      const response = issuedResult(phase("result", {
        result: { destination: "escalate", reason: "Missing regression test", checks: [], findings: [] },
        decision: { kind: "routine", planRevision: true, question: "Add a regression test for the greeting?",
          evidence: "The reviewed task omits a test for the agreed greeting.",
          consequence: "Revise the test plan before implementation." },
      }));
      log("accepted-revision", { runId, stage });
      if (existsSync(join(root, "late-apply-permission"))) await permissionProbe("late-apply-permission");
      while (existsSync(join(root, "hold-revision-response"))) await delay(50);
      return { phaseResult: response, stage, runId };
    }
    writeFileSync(file, readFileSync(file, "utf8").replaceAll("- [ ]", "- [x]"));
    writeFileSync(join(checkout, "greeting.txt"), "Hello\n");
    if (existsSync(join(root, "greeting-control"))) {
      const source = readFileSync(new URL("./greeting-applied.mjs", import.meta.url), "utf8");
      writeFileSync(join(checkout, "greet.mjs"), existsSync(join(root, "repair-greeting"))
        ? source.replace("{ message }", "{ greeting: message }") : source);
    }
  }
  if (stage === "Revise" && existsSync(join(root, "revise-drift-plan"))) {
    if (existsSync(join(root, "reviewed-tasks")))
      writeFileSync(join(workspace.changeDir, "tasks.md"), readFileSync(join(root, "reviewed-tasks")));
    appendFileSync(join(workspace.changeDir, "design.md"), "\nUse the approved Hello greeting as the fixture output.\n");
  }
  if (stage === "Archive") {
    const action = clearance.nextAction;
    if (action.kind === "end-call") return "";
    if (action.kind !== "run-helper") throw Error("Unknown Archive action: " + action.kind);
    while (existsSync(join(root, "pause-before-helper"))) await delay(100);
    if (existsSync(join(root, "close-archive"))) {
      const blockedArchive = phase("result", { result: {
        destination: "escalate", reason: "Stopped before authorization", checks: [], findings: [] } });
      return { phaseResult: issuedResult(blockedArchive), stage, runId };
    }
    if (existsSync(join(root, "check-retired-observe"))) {
      try {
        phase("observe");
        throw Error("The retired Archive action was accepted.");
      } catch (error) {
        if (error.status !== 1 || !JSON.parse(JSON.parse(error.stdout).error)
          .some(issue => issue.code === "invalid_value" && issue.path[0] === "action")) throw error;
        log("retired-observe-rejected", { stage, runId });
      }
    }
    const own = bb("skill", "list").skills.find((s) => s.name === "openspec-loop");
    log("helper-launch", { handoff: action.handoff, attempt: action.attempt });
    const drop = existsSync(join(root, "drop-response"));
    try {
      execFileSync(
        process.execPath,
        [join(dirname(own.filePath), "archive.mjs"), action.handoff, action.attempt],
        { encoding: "utf8", stdio: ["ignore", drop ? "ignore" : "pipe", "pipe"], env: { ...process.env,
          NODE_OPTIONS: [process.env.NODE_OPTIONS, "--import=" + new URL("./count-native.mjs", import.meta.url).href].filter(Boolean).join(" "),
        } },
      );
    } catch (error) {
      const status = error.signal ? "Archive helper signal " + error.signal
        : error.status == null ? "Archive helper failed to start" : "Archive helper exit code " + error.status;
      const evidence = [status, error.stdout, error.stderr].filter(Boolean).join("\n");
      const reason = error.stdout || error.stderr ? evidence : evidence + "\n" + error.message;
      const response = phase("result", { result: { destination: "escalate", reason, checks: [], findings: [] } });
      return { phaseResult: issuedResult(response), stage, runId };
    }
    log("live-archive", { stage });
    while (existsSync(join(root, "pause-after-helper"))) await delay(100);
    if (drop) log("archive-reply-dropped", { stage, runId });
    return "";
  }
  let greetingChecks;
  if (stage === "Verify" && existsSync(join(root, "greeting-control"))) {
    const output = (...args) => greetingCommand(checkout, runId, log, "greet.mjs", ...args);
    const json = JSON.parse(output("--json", "Ada"));
    if (existsSync(join(root, "repair-greeting"))) {
      if (json.greeting !== "Hello, Ada!" || Object.hasOwn(json, "message"))
        throw Error("The control did not reproduce the incorrect JSON key.");
      unlinkSync(join(root, "repair-greeting"));
      const response = phase("result", { result: { destination: "iterate", reason: "JSON output violates the plan.",
        checks: ["node greet.mjs --json Ada"], findings: [{ location: "greet.mjs",
          evidence: "The JSON object uses greeting.", expected: "Return the greeting under message." }] } });
      return { phaseResult: issuedResult(response), stage, runId };
    }
    if (output("Ada") !== "Hello, Ada!\n" || JSON.stringify(json) !== JSON.stringify({message: "Hello, Ada!"}))
      throw Error("Greeting acceptance failed");
    greetingCommand(checkout, runId, log, "--test", "greet.test.mjs");
    if (revisionConfig) {
      if (readFileSync(join(workspace.changeDir, "tasks.md"), "utf8").includes("- [ ]"))
        throw Error("Incomplete greeting task");
      if (!readFileSync(join(checkout, "openspec/specs/greeting/spec.md"), "utf8").includes("### Requirement: Plain greeting"))
        throw Error("Plain greeting contract missing");
      const delta = readFileSync(join(workspace.changeDir, "specs/greeting/spec.md"), "utf8");
      if (!["--json", "message"].every(part => delta.includes(part)) || delta.includes("## REMOVED"))
        throw Error("Reviewed JSON addition changed the plain greeting contract");
      let rejected = false;
      try { output(); } catch (error) { rejected = error.status === 2; }
      if (!rejected) throw Error("Missing greeting arguments were not rejected");
      greetingChecks = JSON.parse(readFileSync(new URL("./greeting-verify-checks.json", import.meta.url), "utf8"));
    }
    log("greeting-verified", { checks: greetingChecks });
  }
  const result = {
    destination: "next",
    checks: stage === "Verify" ? greetingChecks ?? ["Read greeting.txt and checked the completed tracker"] : [],
    findings: [],
    reason: evidence,
  };
  if (revisionConfig && stage === "Review") {
    const delta = readFileSync(join(workspace.changeDir, "specs/greeting/spec.md"), "utf8");
    const beyond = delta.includes("## REMOVED");
    const reason = beyond ? "Removing the plain greeting changes an approved acceptance criterion."
      : "Compared the delta against the approved JSON flag and canonical plain greeting criteria.";
    issuedResult(phase("result", beyond ? {
      result: { destination: "escalate", reason, findings: [], checks: [] },
      decision: { kind: "scope", planRevision: true, question: "Should the plan restore plain-text compatibility?",
        evidence: reason, consequence: "Revise the delta and have a fresh Review check both greeting modes." },
    } : { result: { ...result, reason } }));
    log("scope-reviewed", { runId, scope: beyond ? "beyond-scope" : "within-scope",
      destination: beyond ? "escalate" : "next" });
    return beyond ? "Scope decision requested." : "Greeting plan reviewed.";
  }
  if (revisionConfig && stage === "Verify") {
    issuedResult(phase("result", { result }));
    return "Greeting verification complete.";
  }
  const response = phase("result", { result });
  if (stage === "Review" && existsSync(join(root, "hold-callback"))) {
    // Pause Loop's next read of this worker. BB has saved the terminal turn, yet Loop has yet to record it.
    writeFileSync(join(root, "pause-sdk-read"), JSON.stringify({
      route: "/api/v1/threads/" + process.env.BB_THREAD_ID, ordinal: 1 }));
    log("callback-armed", { runId });
  }
  return { phaseResult: issuedResult(response), stage, runId };
}
function preparedPhase(control, stage, runId, clearance, phase) {
  const { brief, ...evidence } = clearance;
  const briefExact = stage !== "Apply" && brief === control.brief;
  if (stage === "Apply" ? Object.hasOwn(clearance, "brief") : !briefExact)
    throw Error(stage + " received an incorrect brief field.");
  const encoded = JSON.stringify(evidence);
  if (control.brief.trimEnd().split("\n").some(line => encoded.includes(JSON.stringify(line).slice(1, -1))))
    throw Error("Clearance copied brief text outside its field.");
  log("prepared-clearance", { runId, briefExact, clearance: evidence });

  const outcome = (result, decision) => {
    const response = issuedResult(phase("result", { result, decision }));
    return { phaseResult: response, stage, runId };
  };
  const next = { destination: "next", reason: "The fixture plan assessment is complete.", findings: [], checks: [] };
  const answers = evidence.answers.map(entry => entry.answer);
  if (JSON.stringify(answers) !== JSON.stringify(control.directions.slice(0, answers.length)))
    throw Error("The phase received incorrect ordered answers.");
  if (stage === "Apply") {
    if (answers.length !== 2) throw Error("Apply began before both decisions.");
    return outcome({ ...next, destination: "escalate", reason: "Fixture ends at Apply clearance." });
  }
  const count = answers.length;
  const defaultName = ["Guest", "Visitor", "Neighbor"];
  const files = Object.entries(control.omitted).map(([path, addition]) => {
    const file = join(clearance.workspace.changeDir, path);
    return { file, addition, content: readFileSync(file, "utf8") };
  });
  if (stage === "Revise" && count > 0) {
    const selected = /^Use (\w+) for an empty JSON name\.$/.exec(answers.at(-1))?.[1];
    if (selected !== defaultName[count]) throw Error("Revise could not identify the latest authorized fallback.");
    for (const { file, content, addition } of files) {
      if (!content.includes(defaultName[count - 1]) || content.includes(addition))
        throw Error("The fixture plan was already changed before revision.");
      writeFileSync(file, content.replaceAll(defaultName[count - 1], selected) + (count === 2 ? addition : ""));
    }
    return outcome(next);
  }
  if (files.some(({ content, addition }) => !content.includes(defaultName[count]) ||
      content.includes(addition) !== (count === 2)))
    throw Error("Review found unexpected fallback or Unicode criteria in the plan.");
  if (stage === "Review" && count === 0) return outcome(control.finding);
  if (stage === "Revise" || count === 1) return outcome(control.escalation, control.request);
  return outcome(next);
}
// Local test signals. The worker ends the worker turn without forwarding a verdict.
function refusedResult(evidence, stage, runId) {
  return { phaseResult: { accepted: false, evidence }, stage, runId };
}
function issuedResult(response) {
  if (response?.accepted !== true) throw Error("Loop did not accept the phase result: " + JSON.stringify(response));
  return { accepted: true };
}
async function request(line) {
  const m = JSON.parse(line);
  if (!m.method && permissionReplies.has(m.id)) {
    permissionReplies.get(m.id)(m.result ?? m.error);
    permissionReplies.delete(m.id);
    return;
  }
  if (m.id === undefined) return;
  let result = {};
  if (m.method === "initialize")
    result = {
      protocolVersion: 1,
      ...(composer && { _meta: { steering: { supported: true } } }),
      agentCapabilities: { loadSession: true },
      authMethods: [],
      agentInfo: { name: "loop-fixture", version: "1" },
    };
  else if (["session/new", "session/load", "session/resume"].includes(m.method)) {
    checkout = m.params.cwd;
    if (composer) composer.session(m.params.mcpServers);
    const guidance = guidanceControl();
    guidanceInSession = !!guidance && JSON.stringify(m.params).includes(guidance.marker);
    result = {
      sessionId: m.params.sessionId || id,
      models: { currentModelId: "fixture", availableModels: [{ modelId: "fixture", name: "Fixture" }] },
      configOptions,
    };
  } else if (m.method === "session/set_config_option") {
    result = { configOptions };
  } else if (m.method === "_session/steering" && composer) {
    const injected = composer.inject(m.params.prompt.map(p => p.text || "").join("\n"));
    result = { outcome: injected ? "injected" : "promptRequired" };
  } else if (m.method === "session/prompt") {
    const probeText = m.params.prompt.map(part => part.text || "").join("\n");
    if (probeText.includes("LOOP_FIXTURE_HOLD")) {
      // Hold a worker turn open so a Loop execution stays non-terminal until the flag is removed.
      while (existsSync(join(root, "hold-worker"))) await delay(50);
      send({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn" } });
      return;
    }
    const failVerify = join(root, "fail-verify");
    if (existsSync(failVerify) && probeText.includes("\nVerify show-greeting\n")) {
      unlinkSync(failVerify);
      send({ jsonrpc: "2.0", id: m.id, error: {
        code: -32603, message: "Fixture Verify provider refused the prompt",
      } });
      return;
    }
    const update = (update) => send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: m.params.sessionId,
        update,
      },
    });
    let reply;
    try {
      reply = await turn(m.params.prompt, update, m.params.sessionId);
      if (reply?.phaseResult) {
        log("phase-result-submitted", { runId: reply.runId, stage: reply.stage, accepted: reply.phaseResult?.accepted !== false });
        send({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn" } });
        return;
      }
      if (reply === lostRevisionResponse) {
        log("response-dropped-after-acceptance");
        send({ jsonrpc: "2.0", id: m.id, error: { code: -32603,
          message: "Controlled response loss after Loop acceptance" } });
        return;
      }
    } catch (e) {
      log("error", { message: String(e).slice(0, 2400), stderr: e.stderr?.toString().slice(0, 500) });
      reply = JSON.stringify({
        kind: "blocked",
        findings: [],
        checks: [],
        evidence: String(e).slice(0, 900),
      });
    }
    const retentionProbe = join(root, "pause-retention-probe");
    const probe = m.params.prompt.some(part => part.text?.includes("Controlled settlement fixture no-op")) &&
      existsSync(retentionProbe);
    if (probe) {
      update({ sessionUpdate: "tool_call", toolCallId: "retention-fixture-tool",
        title: "Check fixture evidence", kind: "other", status: "in_progress" });
      update({ sessionUpdate: "tool_call_update", toolCallId: "retention-fixture-tool", status: "completed" });
      update({ sessionUpdate: "agent_message_chunk", content: text(reply.slice(0, 1)) });
      // The first delta has to reach BB before the next notification can be coalesced.
      for (let i = 0; i < 300 && existsSync(retentionProbe) && readFileSync(retentionProbe, "utf8") === "first"; i++)
        await delay(100);
    }
    if (reply) update({ sessionUpdate: "agent_message_chunk", content: text(probe ? reply.slice(1) : reply) });
    if (probe) {
      // Let the harness read the delta before the turn becomes eligible for BB pruning.
      for (let i = 0; i < 300 && existsSync(retentionProbe); i++) await delay(100);
      if (existsSync(retentionProbe)) throw Error("Retention fixture did not release the turn");
    }
    result = { stopReason: "end_turn" };
  }
  send({ jsonrpc: "2.0", id: m.id, result });
}
if (process.argv.includes("--version")) console.log("loop-fixture 1.0.0");
else
  createInterface({ input: process.stdin }).on("line", (line) =>
    request(line).catch((e) => log("error", { message: String(e) })),
  );
