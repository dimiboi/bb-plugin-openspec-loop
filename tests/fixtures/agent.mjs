// Deterministic ACP fixture. It runs only in the disposable BB project created
// by stock-integration.py and uses the same bb commands as the packaged skill.
import { readInstalledSkill } from "./read-installed-skill.mjs";
import { createInterface } from "node:readline";
import { appendFileSync, cpSync, existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { execFile, execFileSync, spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
const root = process.env.LOOP_FIXTURE_ROOT;
const revisionConfigPath = join(root, "revision-config.json");
const revisionConfig = existsSync(revisionConfigPath) ? JSON.parse(readFileSync(revisionConfigPath, "utf8")) : undefined;
const lostRevisionResponse = Symbol("lost accepted revision response");
const configOptions = [{
  id: "reasoning", name: "Reasoning", category: "thought_level", type: "select",
  currentValue: "medium", options: [{ value: "medium", name: "Medium" }],
}];
const trace = (entry) => appendFileSync(join(root, "events.jsonl"), JSON.stringify(entry) + "\n");
const send = (v) => {
  if (revisionConfig && v.method === "session/update" && v.params?.update?.sessionUpdate === "agent_message_chunk")
    trace({ thread: process.env.BB_THREAD_ID, action: "text-rendered", length: v.params.update.content?.text?.length ?? 0 });
  process.stdout.write(JSON.stringify(v) + "\n");
};
const text = (v) => ({ type: "text", text: v });
const run = (args) =>
  execFileSync(process.env.BB_CLI || "bb", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const bb = (...args) => JSON.parse(run([...args, "--json"]));
const id = randomUUID();
let checkout;
let mcpServers = [];
let guidanceInSession = false;
const guidanceControl = () => {
  const path = join(root, "brief-guidance-control.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
};
async function submitStockResult(value, repair = false, phaseInput, runId) {
  if (repair && phaseInput) throw Error("A phase forwarding call cannot also be a result repair probe");
  const bridge = mcpServers.find(server => server.name === "bb-bridge");
  if (!bridge) throw Error("Stock ACP tool bridge missing");
  const child = spawn(bridge.command, bridge.args, {
    env: { ...process.env, ...Object.fromEntries(bridge.env.map(({ name, value }) => [name, value])) },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const timeout = setTimeout(() => child.kill(), phaseInput ? 30_000 : 15_000);
  let nextCallId = 1;
  const call = async (name, args) => {
    const requestId = nextCallId++;
    child.stdin.write(JSON.stringify({
      jsonrpc: "2.0", id: requestId, method: "tools/call", params: { name, arguments: args },
    }) + "\n");
    for (let reply = await replies.next(); !reply.done; reply = await replies.next()) {
      const { id: replyId, result, error } = JSON.parse(reply.value);
      if (replyId !== requestId) continue;
      if (error || !result) throw Error("Stock MCP reply failed: " + JSON.stringify(error));
      return result;
    }
    throw Error("Stock MCP bridge closed");
  };
  try {
    await delay(50);
    if (phaseInput) {
      const envelope = await call("openspec_loop_phase", phaseInput);
      if (envelope.isError) throw Error("Loop phase MCP call was refused");
      const first = envelope.content?.[0];
      if (first?.type !== "text" || typeof first.text !== "string")
        throw Error("Loop phase MCP reply must contain a text envelope");
      const parsed = JSON.parse(first.text);
      log("phase-result-envelope", { stage: phaseInput.phase, runId,
        outerKeys: Object.keys(envelope).sort().slice(0, 8), parsedFromText: true });
      value = parsed.workflowResult;
      if (!value || Object.keys(value).join() !== "receipt" ||
          !/^loop-(?:ack|retry)-v1:[a-f0-9]{64}$/.test(value.receipt))
        throw Error("Loop phase MCP text did not contain a singleton opaque workflowResult");
      log("mcp-phase-receipt-issued", { stage: phaseInput.phase, runId, value });
    }
    if (repair) {
      const invalid = await call("bb_workflow_result", { value: {} });
      if (!invalid.isError || !JSON.stringify(invalid).includes("2 corrective retries remain"))
        throw Error("Expected stock in-turn invalid-result rejection: " + JSON.stringify(invalid));
    }
    const valid = await call("bb_workflow_result", { value });
    const accepted = !valid.isError && JSON.stringify(valid).includes("accepted");
    if (!accepted) throw Error("Expected stock accepted structured result: " + JSON.stringify(valid));
    if (phaseInput) log("mcp-phase-receipt-submitted", { stage: phaseInput.phase, runId, value, accepted });
    if (repair) log("in-turn-repair-rejected");
    await delay(50);
    return value;
  } finally {
    clearTimeout(timeout);
    child.stdin.end();
    child.kill();
  }
}
function log(message, extra = {}) {
  trace({ thread: process.env.BB_THREAD_ID, action: message, ...extra });
}
const completionFollowUp = "BB will wake this thread when the workflow finishes. I’ll report whether the archive was confirmed and the checkout released, or what’s holding it.";
function launchReply(command, launch) {
  const status = launch.workflowId ? launch : bb("openspec-loop", "status", launch.handoff);
  const { workflowId, stockStatus, phase } = status;
  if (!workflowId || !["queued", "running"].includes(stockStatus)) {
    const report = command === "advance" ? status : workflowId ? bb("openspec-loop", "status", workflowId) : status;
    log("parent-launch-outcome", { command, handoff: report.handoff, workflowId, stockStatus: report.stockStatus });
    return JSON.stringify(report);
  }
  const preview = `::workflow-preview{run="${workflowId}"}`;
  const report = `${workflowId} is ${stockStatus} (${phase ?? "phase pending"}). ${completionFollowUp}`;
  log("parent-receipt", { command, workflowId, stockStatus, phase, preview, report });
  return report + "\n\n" + preview;
}
async function turn(prompt, update) {
  const message = prompt.map((p) => p.text || p.resource?.text || "").join("\n");
  const guidance = guidanceControl();
  if (guidance && (message.includes(guidance.brief) || message.includes("LOOP_GUIDANCE_CHILD_PROBE"))) {
    // Transport observation only, before any fixture-authored planning/action.
    log("guidance-observed", { role: message.includes(guidance.brief) ? "parent" : "workflow-child",
      instructionsPresent: guidanceInSession || message.includes(guidance.marker),
      receivedNaturalBrief: message.includes(guidance.brief),
      transport: guidanceInSession ? "session" : "prompt" });
    return "Guidance transport observed by deterministic fixture.";
  }
  if (message.includes("Structured result missing or invalid (") && /Corrective turn \d+ of \d+/.test(message))
    log("result-correction");
  const match = /^Assignment (\{[^\n]+\})$/m.exec(message);
  if (!match) {
    if (message.includes("LOOP_FIXTURE_START")) {
      const own = bb("skill", "list").skills.find((s) => s.name === "openspec-loop");
      const skill = bb("skill", "show", own.id).content;
      if (!skill.includes("bb openspec-loop start"))
        throw Error("Parent skill is missing the registered entry point.");
      if (![completionFollowUp, "End the turn after the receipt by default", "follow it through",
        "give one current progress report and end the turn", "explicitly asks for ongoing updates in chat",
        "send the first report as a user-visible assistant message before calling a wait tool",
        "When a status read shows a phase the owner asked to hear about, your next action is to send that report as a user-visible assistant message"].every(rule => skill.includes(rule)))
        throw Error("Parent skill is missing the completion follow-up instructions.");
      if (!["checkoutReleased", "runPhase", "stockError", "callPhase", "providerCause", "failedDispatch", "background-tasks list"].every(field => skill.includes(field)))
        throw Error("Parent skill is missing the stock reporting instructions.");
      if (!["historical stock evidence", "recorded writer identifiers", "end automatic settlement polling"].every(rule => skill.includes(rule)))
        throw Error("Parent skill is missing the current closeout reporting instructions.");
      if (!["recovery", "--verify-only", "--accept-missing-exit", "--risk-acceptance ''", "missingExitException", "exact replay"].every(field => skill.includes(field)))
        throw Error("Parent skill is missing the Verify recovery instructions.");
      log("parent-opened", { source: own.filePath });
      writeFileSync(join(root, "owner"), process.env.BB_THREAD_ID);
      if (existsSync(join(root, "brief-control.json"))) {
        const brief = JSON.parse(readFileSync(join(root, "brief-control.json"), "utf8")).brief;
        const preparation = bb("openspec-loop", "prepare", "show-greeting", "--brief", brief);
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
      // One named and one bare start: the bare form resolves the only active change and must replay the named one.
      const prepare = (...name) =>
        new Promise((resolve, reject) =>
          execFile(
            process.env.BB_CLI || "bb",
            ["openspec-loop", "start", ...name, "--json"],
            (e, stdout, stderr) => (e ? reject(Error(stderr || e.message)) : resolve(JSON.parse(stdout))),
          ),
        );
      const submissions = await Promise.all([prepare("show-greeting"),
        existsSync(join(root, "brief-control.json")) ? prepare("show-greeting") : prepare()]);
      if (submissions[0].handoff !== submissions[1].handoff || submissions.some(v => v.submit))
        throw Error("Concurrent submissions lost exclusivity.");
      const out = submissions.find(v => v.workflowId);
      if (!out) throw Error("Missing acknowledged stock run: " + JSON.stringify(submissions));
      writeFileSync(join(root, "submission.json"), JSON.stringify(out));
      return launchReply("start", out);
    }
    if (
      !existsSync(join(root, "owner")) ||
      readFileSync(join(root, "owner"), "utf8") !== process.env.BB_THREAD_ID
    )
      return "ready";
    if (revisionConfig && message.includes("LOOP_FIXTURE_SCOPE_REPLY")) {
      const { handoff } = JSON.parse(readFileSync(join(root, "submission.json"), "utf8"));
      const status = bb("openspec-loop", "status", handoff);
      if (!status.decision || status.decision.answer) throw Error("No unanswered scope decision");
      bb("openspec-loop", "answer", handoff, status.attempt, status.decision.id,
        "--answer", "Preserve plain-text output and implement the additional JSON flag.");
      log("owner-decision-answered");
      return launchReply("advance", bb("openspec-loop", "advance", status.workflowId));
    }
    if (message.includes("LOOP_FIXTURE_RESUME")) {
      const { handoff } = JSON.parse(readFileSync(join(root, "submission.json"), "utf8"));
      return launchReply("resume", bb("openspec-loop", "resume", handoff));
    }
    const oneOff = message.includes("How’s it going?");
    if (oneOff || message.includes("Send ongoing updates in chat while the run is active.")) {
      const { handoff } = JSON.parse(readFileSync(join(root, "submission.json"), "utf8"));
      const progress = () => bb("openspec-loop", "status", handoff);
      const report = ({ workflowId, stockStatus, phase }) => `Workflow ${workflowId} is ${stockStatus} (${phase ?? "phase pending"}).`;
      let status = progress();
      if (oneOff) return report(status);
      let previous;
      while (["queued", "running"].includes(status.stockStatus)) {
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
    const notice = /\[BB workflow finished [^\]]*?(wfr_[\w-]+)\]/.exec(message);
    if (!notice) return "ready";
    const [, notification] = notice;
    // A parent that misses the notice: it records it and makes no status or advance call.
    if (existsSync(join(root, "ignore-notice"))) {
      log("parent-notice", { notification });
      return "Noted.";
    }
    if (revisionConfig || existsSync(join(root, "apply-drift")) || existsSync(join(root, "apply-drift-limit"))) {
      const advance = () => new Promise((resolve, reject) => execFile(process.env.BB_CLI || "bb",
        ["openspec-loop", "advance", notification, ...(revisionConfig?.cliMode === "text" ? [] : ["--json"])],
        (error, stdout, stderr) => {
          if (error) return reject(Error(stderr || error.message));
          const receipt = JSON.parse(stdout);
          log("advance-receipt", { notification, cliMode: revisionConfig?.cliMode ?? "json", receipt });
          resolve(receipt);
        }));
      const receipts = await Promise.all(Array.from({ length: revisionConfig?.notices === "concurrent" ? 2 : 1 }, advance));
      const status = receipts.find(value => value.disposition === "confirmed-archive" && value.checkoutReleased) ??
        receipts.find(value => value.disposition === "confirmed-archive") ??
        receipts.find(value => value.workflowId && value.workflowId !== notification) ?? receipts[0];
      log("parent-report", { ...status, notification, notice: notice[0],
        injected: message.includes("LOOP_FIXTURE_INJECTED_NOTICE") });
      return launchReply("advance", status);
    }
    let status;
    try {
      status = bb("openspec-loop", "status", notification);
    } catch (error) {
      if (!/Unknown Loop handoff|Only the owning parent/.test(String(error.stderr))) throw error;
      log("parent-unmatched", { notification });
      return "No matching Loop run.";
    }
    if (status.workflowId !== notification) throw Error("Completion status selected another run.");
    const { disposition, checkoutReleased, inspectionReason, inspection, stockStatus, outcome, runPhase, stockError, failedDispatch,
      runResult, callId, callPhase, callChild, callResult, callError, providerCause, settlement, recovery, processes } = status;
    const nextAction = settlement ? "check after settlement" : disposition === "inspection" ? "owner inspection" : undefined;
    const summary = disposition === "inspection"
      ? `Inspection required. ${inspectionReason}. Checkout and spec root ${inspection.specRoot} remain held.`
      : undefined;
    const report = { disposition, checkoutReleased, inspectionReason, inspection, stockStatus, outcome, runPhase, stockError, runResult,
      callId, callPhase, callChild, callResult, callError, providerCause, settlement, recovery, processes, nextAction, summary,
      workerReport: failedDispatch ? "No " + runPhase + " worker started" : undefined };
    log("parent-report", { ...report, notification, notice: notice[0] });
    return JSON.stringify(report);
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
  const runId = /run (wfr_[^\]]+)\]/.exec(message)?.[1];
  const data = { handoff: args.handoff, attempt: args.attempt, phase: stage };
  const phase = (action, more = {}) =>
    bb("openspec-loop", "phase", JSON.stringify({ ...data, action, ...more }));
  const proposal = join(root, "node-free-proposal");
  // Five Review/Revise rounds put the held Review worker on the second stock history page.
  const reviewRound = stage === "Review" && existsSync(proposal)
    ? (existsSync(join(root, "events.jsonl")) ? readFileSync(join(root, "events.jsonl"), "utf8") : "").split("\n")
        .filter(line => line && JSON.parse(line).action === "pagination-finding").length + 1
    : 0;
  if (reviewRound === 6) {
    log("pagination-worker-active", { runId });
    while (existsSync(proposal)) await delay(50);
  }
  let clearance;
  let waitingOn;
  const waiting = (kind, reason) => {
    if (waitingOn?.kind !== kind || waitingOn.reason !== reason)
      log("waiting", { stage, runId, kind, reason });
    waitingOn = { kind, reason };
  };
  for (let i = 0; i < 45; i++) {
    try {
      clearance = phase("begin", { roots: [checkout] });
    } catch (e) {
      waiting("gate-error", (String(e.stderr ?? "").trim() || String(e.message)).slice(0, 600));
      if (revisionConfig && stage === "Apply" && existsSync(join(root, "accepted-revision.json")) &&
          /owning parent must advance|Owner decision or independent plan review pending/.test(String(e.stderr))) {
        log("revision-retry-denied", { runId, stage });
        return refusedResult("Accepted Apply revision awaits parent advancement.", stage, runId, args);
      }
      if (
        existsSync(join(root, "direct-resume")) &&
        readFileSync(join(root, "direct-resume"), "utf8") === args.attempt &&
        /No clearance/.test(String(e.stderr))
      ) {
        log("separate-denied", { stage, runId });
        return refusedResult("Separate stock resume denied Loop clearance", stage, runId, args);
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
  if (stage === "Review" && existsSync(join(root, "pause-first"))) {
    while (existsSync(join(root, "pause-first"))) await delay(250);
  }
  if (stage === "Review" && args.change === "reuse-checkout" && existsSync(join(root, "block-reuse")))
    { const reuse = phase("result", { result: {
      kind: "blocked", evidence: "Reuse fixture blocked Review", checks: [], findings: [] } });
      return { stockResult: issuedResult(reuse, args), stage, runId }; }
  let evidence = stage + " complete";
  let correctedSkillOpening = false;
  if (clearance.skill) {
    const expected = clearance.skill;
    if (revisionConfig && stage === "Verify" && !existsSync(join(root, "opened-digest-omitted"))) {
      writeFileSync(join(root, "opened-digest-omitted"), "once");
      const correction = phase("opened", { source: expected.path });
      if (correction.accepted !== false || correction.workflowResult || correction.correction?.action !== "opened" ||
          !correction.correction.missing?.includes("digest") || correction.correction.source !== expected.path ||
          !correction.correction.instruction?.trim())
        throw Error("Missing explicit same-worker correction for omitted skill digest");
      log("opened-missing-digest", { stage, runId, correction });
      let denied = false;
      try {
        const refusal = phase("result", { result: { kind: "clean", findings: [], checks: ["Unopened skill probe"],
          evidence: "This result must be refused until the selected skill is opened." } });
        denied = refusal.accepted === false && !refusal.workflowResult && refusal.correction?.action === "opened";
      } catch (error) {
        if (!/Open the selected installed skill before phase work/.test(String(error.stderr))) throw error;
        denied = true;
      }
      if (!denied) throw Error("Omitted skill digest incorrectly granted phase result acceptance");
      log("opened-before-correction-denied", { stage, runId });
      while (existsSync(join(root, "hold-opened-correction"))) await delay(50);
      correctedSkillOpening = true;
    }
    let openedResponse;
    const readPhase = correctedSkillOpening ? (action, fields) => {
      const response = phase(action, fields);
      if (action === "opened") {
        if (response.accepted !== true) throw Error("Corrected skill opening was not accepted");
        openedResponse = response;
      }
      return response;
    } : phase;
    const read = readInstalledSkill(stage, expected, bb("skill", "list").skills, readPhase);
    if (read.blocked) {
      if (existsSync(proposal)) log("error", { message: read.blocked.evidence });
      return { stockResult: issuedResult(read.blocked, args), stage, runId };
    }
    const content = read.bytes;
    if (correctedSkillOpening) log("opened-corrected", { stage, runId, accepted: openedResponse.accepted });
    log("opened", { stage, path: expected.path });
    const instruction = /^Record the evidence word (\S+)\.$/m.exec(content.toString());
    // The accepted evidence record can carry an earlier worker's word, so check the instruction sentence.
    if (!instruction || message.includes(instruction[0]))
      throw Error("Expected an instruction only in the installed skill.");
    evidence = instruction[1];
  }
  if (existsSync(join(root, "check-assignment-delivery"))) {
    const testPreparation = [
      "select and verify the repository-declared runtime",
      "required dependencies are usable in the actual test environment",
      "focused regression, direct reproduction, or targeted stock case before starting an expensive test matrix",
    ];
    const expected = {
      Review: [
        "Independently check the entire plan against the applicable canonical requirements and scenarios",
        "begin clearance for strict validation and isolated native archive",
        "Run any agreed additional check",
        "repeats its native assessment when recording a non-blocked Review result",
      ],
      Apply: testPreparation,
      Verify: [
        ...testPreparation,
        "expected correction once your commands settle",
        "return blocked and identify the prerequisite and affected checks",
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
  if (revisionConfig && stage === "Apply" && !existsSync(join(root, "accepted-revision.json"))) {
    const beyond = revisionConfig.scope === "beyond";
    const report = phase("result", {
      result: { kind: "blocked", evidence: beyond ? "Propose removing plain-text compatibility." :
        "Reuse the existing greeting formatter.", findings: [], checks: [] },
      decision: { question: beyond ? "May JSON replace plain-text output?" : "Reuse the existing formatter?",
        evidence: beyond ? "This changes the approved plain greeting criterion." : "Both output contracts remain unchanged.",
        consequence: "Revise the plan and independently review its scope.", planRevision: true },
    });
    writeFileSync(join(root, "accepted-revision.json"), JSON.stringify(report));
    log("accepted-revision", { runId, kind: report.kind, reroute: report.reroute });
    // The driver can deliver an early duplicate while stock is provably still waiting on this response.
    while (existsSync(join(root, "hold-revision-response"))) await delay(50);
    return revisionConfig.delivery === "lost" ? lostRevisionResponse : JSON.stringify(report);
  }
  if (revisionConfig && stage === "Revise") {
    while (existsSync(join(root, "hold-first-revise"))) await delay(50);
    const file = join(args.workspace.changeDir, "tasks.md");
    appendFileSync(file, "\nReuse the existing greeting formatter for both output modes.\n");
    if (revisionConfig.scope === "beyond") {
      const delta = join(args.workspace.changeDir, "specs/greeting/spec.md");
      const backup = join(root, "approved-greeting-delta");
      if (!existsSync(backup)) {
        writeFileSync(backup, readFileSync(delta));
        appendFileSync(delta, "\n## REMOVED Requirements\n\n### Requirement: Plain greeting\n**Reason**: Switch to JSON only.\n**Migration**: Use JSON output.\n");
      } else writeFileSync(delta, readFileSync(backup));
    }
    log("plan-revised", { runId });
  }
  if (stage === "Apply") {
    if (existsSync(join(root, "close-apply"))) {
      writeFileSync(join(checkout, "partial.txt"), "Partial authentication edits\n");
      const blockedResponse = phase("result", {
        result: {kind: "blocked", evidence: "Authentication design pending", checks: [], findings: []},
        decision: {question: "Which authentication method?", evidence, consequence: "Select an implementation.", planRevision: false},
      });
      return { stockResult: issuedResult(blockedResponse, args), stage, runId };
    }
    const file = join(args.workspace.changeDir, "tasks.md");
    // apply-drift drifts the plan once and then implements normally. apply-drift-limit drifts on every Apply.
    const drifted = readFileSync(join(root, "events.jsonl"), "utf8").split("\n")
      .filter(line => line && JSON.parse(line).action === "apply-drift").length;
    if (existsSync(join(root, "apply-drift-limit")) || (existsSync(join(root, "apply-drift")) && !drifted)) {
      const reviewed = readFileSync(file);
      const result = { kind: "done", evidence, checks: [], findings: [] };
      writeFileSync(file, "- [ ] Implement a different greeting\n");
      try {
        const drift = phase("result", { result });
        if (!drift.workflowResult && drift.kind !== "blocked") throw Error("Apply drift did not record a block.");
        log("apply-drift", { runId, verdict: drift });
      } finally {
        writeFileSync(file, reviewed);
      }
      const retry = phase("result", { result });
      log("apply-restored", { runId, verdict: retry });
      return { stockResult: issuedResult(retry, args), stage, runId };
    }
    writeFileSync(file, readFileSync(file, "utf8").replaceAll("- [ ]", "- [x]"));
    writeFileSync(join(checkout, "greeting.txt"), "Hello\n");
    if (existsSync(join(root, "greeting-control"))) {
      writeFileSync(join(checkout, "greet.mjs"), readFileSync(new URL("./greeting-applied.mjs", import.meta.url)));
    }
  }
  // Each pagination round's revision changes the plan, so the checker's next findings are on new inputs.
  if (stage === "Revise" && existsSync(proposal))
    appendFileSync(join(args.workspace.changeDir, "tasks.md"), "\nFixture revision " + Date.now() + "\n");
  if (reviewRound > 0) {
    const result = phase("result", { result: {
      kind: "findings", evidence: "Pagination fixture review " + reviewRound, checks: [],
      findings: [{ location: "design.md", evidence: "Fixture round " + reviewRound, expected: "Run the next fixture revision" }],
    } });
    log("pagination-finding", { runId });
    return { stockResult: issuedResult(result, args), stage, runId };
  }
  if (stage === "Archive") {
    if (existsSync(join(root, "close-archive")))
      return JSON.stringify({kind: "blocked", evidence: "Stopped before authorization", checks: [], findings: []});
    let action = clearance.nextAction;
    const observe = () => phase("observe");
    if (existsSync(join(root, "early-observe"))) {
      const correction = observe();
      log("early-observe", correction);
      action = correction.nextAction;
    }
    if (action.kind === "run-helper") {
      const own = bb("skill", "list").skills.find((s) => s.name === "openspec-loop");
      log("helper-launch", { handoff: action.handoff, attempt: action.attempt });
      try {
        execFileSync(
          process.execPath,
          [join(dirname(own.filePath), "archive.mjs"), action.handoff, action.attempt],
          { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env,
            NODE_OPTIONS: [process.env.NODE_OPTIONS, "--import=" + new URL("./count-native.mjs", import.meta.url).href].filter(Boolean).join(" "),
          } },
        );
      } catch (error) {
        const status = error.signal ? "Archive helper signal " + error.signal
          : error.status == null ? "Archive helper failed to start" : "Archive helper exit code " + error.status;
        const evidence = [status, error.stdout, error.stderr].filter(Boolean).join("\n");
        return JSON.stringify({ kind: "blocked", evidence: error.stdout || error.stderr ? evidence : evidence + "\n" + error.message,
          checks: [], findings: [] });
      }
      const drop = existsSync(join(root, "drop-response"));
      log("live-archive", { stage });
      while (existsSync(join(root, "pause-observe"))) await delay(100);
      if (drop) {
        // Simulate loss between the completed move and a stock waiting result.
        return JSON.stringify({
          kind: "blocked",
          checks: [],
          findings: [],
          evidence: "Native invocation settled; confirmation response lost",
        });
      }
    } else if (action.kind !== "observe") throw Error("Unknown Archive action: " + action.kind);
    const outcome = observe();
    log("observation", { outcome });
    if (!outcome.workflowResult) throw Error("Missing Loop-issued Archive result.");
    return JSON.stringify(outcome.workflowResult);
  }
  let greetingChecks;
  if (stage === "Verify" && existsSync(join(root, "greeting-control"))) {
    const output = (...args) => execFileSync(process.execPath, ["greet.mjs", ...args], { cwd: checkout, encoding: "utf8" });
    if (output("Ada") !== "Hello, Ada!\n" || JSON.stringify(JSON.parse(output("--json", "Ada"))) !== JSON.stringify({message: "Hello, Ada!"}))
      throw Error("Greeting acceptance failed");
    execFileSync(process.execPath, ["--test", "greet.test.mjs"], { cwd: checkout });
    if (revisionConfig) {
      if (readFileSync(join(args.workspace.changeDir, "tasks.md"), "utf8").includes("- [ ]"))
        throw Error("Incomplete greeting task");
      if (!readFileSync(join(checkout, "openspec/specs/greeting/spec.md"), "utf8").includes("### Requirement: Plain greeting"))
        throw Error("Plain greeting contract missing");
      const delta = readFileSync(join(args.workspace.changeDir, "specs/greeting/spec.md"), "utf8");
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
    kind: ["Review", "Verify"].includes(stage) ? "clean" : "done",
    checks: stage === "Verify" ? greetingChecks ?? ["Read greeting.txt and checked the completed tracker"] : [],
    findings: [],
    evidence,
    // A Review of a revised plan must classify the revision. A first Review accepts the fields too.
    ...(stage === "Review" && { scope: revisionConfig &&
      readFileSync(join(args.workspace.changeDir, "specs/greeting/spec.md"), "utf8").includes("## REMOVED")
      ? "beyond-scope" : "within-scope", scopeReason: revisionConfig
      ? "Compared the revised delta against the approved JSON flag and canonical plain greeting criteria"
      : "The fixture revision keeps the approved proposal" }),
  };
  if (revisionConfig && stage === "Review") log("scope-reviewed", { runId, scope: result.scope, reason: result.scopeReason });
  if (stage === "Verify" && args.step && existsSync(join(root, "mcp-phase-forward")))
    return { mcpPhaseInput: { ...data, action: "result", result }, stage, runId };
  const response = phase("result", { result });
  return { stockResult: issuedResult(response, args), stage, runId };
}
// What Loop issues for stock: a singleton receipt for a single phase, or a compact receipt with typed routing
// fields for a full run. Anything else would mean the verdict itself is being relayed.
// A worker denied clearance has no Loop verdict to relay. A receipt run takes its unrecorded form, which grants nothing.
function refusedResult(evidence, stage, runId, args) {
  return { stockResult: { receipt: "unrecorded", ...(!args.step && { kind: "blocked" }), reason: evidence }, stage, runId };
}
function issuedResult(response, args) {
  const value = response.workflowResult;
  if (!args.step) {
    if (!value || !/^loop-rc-v1:[a-f0-9]{64}$/.test(value.receipt) ||
        !Object.keys(value).every(key => ["receipt", "kind", "retryable", "reroute", "stop"].includes(key)) ||
        !["done", "clean", "findings", "blocked"].includes(value.kind))
      throw Error("Missing compact Loop receipt");
    return value;
  }
  if (!value || Object.keys(value).join() !== "receipt" || !/^loop-(?:ack|retry)-v1:[a-f0-9]{64}$/.test(value.receipt))
    throw Error("Missing opaque Loop receipt");
  return value;
}
async function request(line) {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  let result = {};
  if (m.method === "initialize")
    result = {
      protocolVersion: 1,
      agentCapabilities: { loadSession: true },
      authMethods: [],
      agentInfo: { name: "loop-fixture", version: "1" },
    };
  else if (["session/new", "session/load", "session/resume"].includes(m.method)) {
    checkout = m.params.cwd;
    mcpServers = m.params.mcpServers ?? [];
    const guidance = guidanceControl();
    guidanceInSession = !!guidance && JSON.stringify(m.params).includes(guidance.marker);
    result = {
      sessionId: m.params.sessionId || id,
      models: { currentModelId: "fixture", availableModels: [{ modelId: "fixture", name: "Fixture" }] },
      configOptions,
    };
  } else if (m.method === "session/set_config_option") {
    result = { configOptions };
  } else if (m.method === "session/prompt") {
    const probeText = m.params.prompt.map(part => part.text || "").join("\n");
    const stockCorrectionProbePath = join(root, "stock-correction-started-" + process.env.BB_THREAD_ID);
    const stockCorrectionProbeStarted = existsSync(stockCorrectionProbePath);
    const correctionProbe = existsSync(join(root, "stock-correction-probe")) &&
      (stockCorrectionProbeStarted || probeText.includes("LOOP_FIXTURE_STOCK_CORRECTION"));
    if (correctionProbe) {
      if (!stockCorrectionProbeStarted) {
        writeFileSync(stockCorrectionProbePath, "once\n");
        log("stock-correction-ended-without-result");
      } else {
        if (!probeText.includes("Structured result missing or invalid (") ||
            !probeText.includes("Corrective turn 1 of 2."))
          throw Error("Expected the first genuine stock corrective input");
        await submitStockResult({ receipt: "fixture-corrected" });
        log("stock-correction-submitted");
      }
      send({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn" } });
      return;
    }
    if (m.params.prompt.some(part => part.text?.includes("LOOP_FIXTURE_RETRYABLE_ERROR"))) {
      send({ jsonrpc: "2.0", id: m.id, error: {
        code: -32603, message: "Fixture retryable provider failure",
      } });
      return;
    }
    if (probeText.includes("LOOP_FIXTURE_HOLD")) {
      // Hold a worker turn open so a stock run stays non-terminal until the flag is removed.
      while (existsSync(join(root, "hold-worker"))) await delay(50);
      send({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn" } });
      return;
    }
    if (existsSync(join(root, "fail-verify")) &&
        m.params.prompt.some(part => part.text?.includes("\nVerify show-greeting\n"))) {
      // The flag holds the number of refusals left: Loop retries a failed Verify call once, so a failed Verify
      // disposition is two refused calls.
      // "always" refuses every Verify prompt without decrementing, until the flag is removed. An optional
      // fail-verify-message file replaces the fixed refusal text.
      const flag = readFileSync(join(root, "fail-verify"), "utf8").trim() || "1";
      if (flag !== "always") {
        const refusals = Number(flag);
        if (refusals > 1) writeFileSync(join(root, "fail-verify"), String(refusals - 1));
        else unlinkSync(join(root, "fail-verify"));
      }
      const custom = join(root, "fail-verify-message");
      send({ jsonrpc: "2.0", id: m.id, error: {
        code: -32603, message: existsSync(custom) ? readFileSync(custom, "utf8").trim() : "Fixture Verify provider refused the prompt",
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
      reply = await turn(m.params.prompt, update);
      // The correction probe replaces the structured result with unstructured output so stock must correct it.
      const corrupted = existsSync(join(root, "pause-correction-dispatch")) &&
        m.params.prompt.some(part => part.text?.includes("\nReview reuse-checkout\n"));
      if ((reply?.stockResult || reply?.mcpPhaseInput) && !corrupted) {
        // The in-turn repair probe also covers a compact result: stock rejects an invalid value before the valid one.
        const repairFlag = join(root, "in-turn-apply-repair");
        const probing = !reply.mcpPhaseInput && existsSync(repairFlag) && m.params.prompt.some(part => part.text?.includes("\nApply show-greeting\n"));
        if (probing) unlinkSync(repairFlag);
        const submitted = await submitStockResult(reply.stockResult, probing, reply.mcpPhaseInput, reply.runId);
        log("compact-result-submitted", { runId: reply.runId, stage: reply.stage, value: submitted, rendered: false });
        send({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn" } });
        return;
      }
      if (reply === lostRevisionResponse) {
        log("response-dropped-before-stock");
        send({ jsonrpc: "2.0", id: m.id, error: { code: -32603,
          message: "Controlled response loss after Loop acceptance" } });
        return;
      }
      if (existsSync(join(root, "pause-correction-dispatch")) &&
          m.params.prompt.some(part => part.text?.includes("\nReview reuse-checkout\n")))
        reply = "Unstructured fixture output";
      const repairFlag = join(root, "in-turn-apply-repair");
      if (existsSync(repairFlag) && m.params.prompt.some(part => part.text?.includes("\nApply show-greeting\n"))) {
        unlinkSync(repairFlag);
        await submitStockResult(JSON.parse(reply), true);
        send({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn" } });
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
      // The first delta has to reach stock before the next notification can be coalesced.
      for (let i = 0; i < 300 && existsSync(retentionProbe) && readFileSync(retentionProbe, "utf8") === "first"; i++)
        await delay(100);
    }
    update({ sessionUpdate: "agent_message_chunk", content: text(probe ? reply.slice(1) : reply) });
    if (probe) {
      // Let the harness read the delta before the turn becomes eligible for stock pruning.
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
