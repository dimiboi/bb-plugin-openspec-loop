// Deterministic workers for the packaged revisit trials. Run actual fixture
// commands and keep observations in the disposable trace, outside the checkout.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function greetingCommand(checkout, runId, log, ...args) {
  const start = Date.now();
  let status = 0;
  try {
    return execFileSync(process.execPath, args, { cwd: checkout, encoding: "utf8", timeout: 15_000 });
  } catch (error) {
    status = error.status;
    throw error;
  } finally {
    log("verify-command", { runId, command: args.join(" "), start, end: Date.now(), status });
  }
}

const keyTask = "Test that message is the only JSON field";
const plainTask = "Check that plain greetings retain their trailing newline";
const omission = { location: "tasks.md", evidence: "No explicit regression case for the plain greeting newline.",
  expected: plainTask };
const routine = { kind: "routine", planRevision: true, question: "Add the missing plain-text regression case?",
  evidence: omission.evidence, consequence: "Revise the test plan while preserving both greeting modes." };

const welcome = {
  kind: "scope", planRevision: true,
  question: "Which salutation should --welcome print before the name? Choose one or enter one to four words in English letters (40 characters at most, different from Hello).",
  evidence: "The agreed CLI covers only plain and JSON output. A requested alternate greeting needs a product choice.",
  consequence: "Add --welcome as a third mode and preserve plain and JSON output.",
};

export function revisit(variant, stage, runId, checkout, clearance, log, composer = false) {
  const { accepted, evidence, answers, rechecks, workspace } = clearance;
  // Resolve by exact call, including after a detour through independent Review.
  const calls = new Map(accepted.map(a => [a.acceptanceId ?? a.call, a]));
  const review = calls.get(rechecks.Review?.verdict);
  const verify = calls.get(rechecks.Verify?.verdict);
  const rounds = accepted.filter(a => a.phase === "Verify" && a.result.destination === "iterate").length;
  log("revisit-input", { stage, runId, evidence, answers, rechecks,
    calls: accepted.map(({ call, run, attempt, child, phase, result, match, acceptanceId }) =>
      ({ call, run, attempt, child, phase, result, match, acceptanceId })) });
  const file = join(workspace.changeDir, "tasks.md");
  const tasks = readFileSync(file, "utf8");
  const delta = join(workspace.changeDir, "specs/greeting/spec.md");
  const phrase = composer && answers[0]?.answer.trim();
  const greeting = phrase + ", Ada!";
  const next = reason => ({ result: { destination: "next", reason, findings: [], checks: [] } });
  if (stage === "Review") {
    if (variant === "combined" && !tasks.includes(keyTask)) {
      return { result: { destination: "iterate", reason: "The plan omits a JSON compatibility case.", checks: [],
        findings: [{ location: "tasks.md", evidence: "No test limits the object to its sole approved field.",
          expected: keyTask }] } };
    }
    if (answers.length) assert.ok(tasks.includes(plainTask));
    if (phrase) {
      const plan = readFileSync(delta, "utf8");
      assert.ok(plan.includes("sole field is message") && plan.includes("Hello, Ada!") &&
        plan.includes("--welcome") && plan.includes(greeting) && tasks.includes(greeting));
    }
    return next("Compared both output contracts and the test plan.");
  }
  if (stage === "Revise") {
    const task = review ? review.result.findings[0].expected : plainTask;
    assert.equal(task, answers.length ? plainTask : keyTask);
    assert.ok(!tasks.includes(task));
    appendFileSync(file, "- [ ] " + task + "\n");
    if (phrase) {
      appendFileSync(file, "- [ ] Verify that --welcome Ada prints " + greeting + "\n");
      appendFileSync(delta, `
### Requirement: Alternate greeting
The CLI SHALL support --welcome without changing plain or JSON output.

#### Scenario: Explicit alternate greeting
- **WHEN** invoked as \`greet --welcome Ada\`
- **THEN** stdout is \`${greeting}\` followed by a newline
`);
    }
    return next("Added the missing acceptance case.");
  }

  const implementation = join(checkout, "greet.mjs");
  const source = readFileSync(new URL("./greeting-applied.mjs", import.meta.url), "utf8");
  const incorrect = key => source.replace("{ message }", "{ " + key + ": message }");
  if (stage === "Apply") {
    if (variant === "eighth" && rounds === 1 && !answers.length) {
      return { decision: { ...routine, kind: "scope", question: "May the CLI switch to JSON only?",
          evidence: "This would remove plain-text compatibility." },
        result: { destination: "escalate", reason: "Preserve or replace plain output?", findings: [], checks: [] } };
    }
    if (answers.length && tasks.includes("- [ ]")) {
      assert.ok(tasks.includes("- [x] Add JSON output") && tasks.includes("- [ ] " + plainTask));
      assert.ok(readFileSync(implementation, "utf8").includes("greeting: message"));
      log("revisited-completed-task", { runId });
    }
    writeFileSync(file, tasks.replaceAll("- [ ]", "- [x]"));
    let candidate = source;
    if (variant === "twice" && rounds < 2)
      candidate = (rounds ? source : incorrect("greeting")).replace("Hello,", "Hi,");
    if (variant === "unchanged" || variant === "eighth" || (variant === "combined" && !rounds) ||
        (variant === "verify" && !answers.length))
      candidate = incorrect(variant === "eighth" && rounds ? "greeting" + (rounds + 1) : "greeting");
    if (phrase) {
      candidate = source.replace("if (json) args.shift();",
        "const alternate = args[0] === '--welcome';\nif (json || alternate) args.shift();")
        .replace("Hello,", "${alternate ? " + JSON.stringify(phrase) + " : 'Hello'},");
    }
    writeFileSync(implementation, candidate);
    if (variant === "combined" && !answers.length)
      return { decision: routine, result: { destination: "escalate", reason: omission.evidence, findings: [], checks: [] } };
    const result = next(verify ? "Rechecked the completed task and JSON implementation." : "Implemented greeting modes.");
    if (verify) {
      const json = JSON.parse(execFileSync(process.execPath, ["greet.mjs", "--json", "Ada"], { cwd: checkout }));
      result.result.checks.push("JSON fields observed: " + Object.keys(json).join(", "));
    }
    return result;
  }

  assert.equal(stage, "Verify");
  assert.ok(tasks.includes("- [x]") && !tasks.includes("- [ ]"));
  const json = JSON.parse(greetingCommand(checkout, runId, log, "greet.mjs", "--json", "Ada"));
  // The clean contrast deliberately uses a mistaken first check. The repair
  // leaves correct input intact and the next verifier checks the actual contract.
  const mistaken = variant === "clean" && !rounds;
  try {
    assert.deepEqual(Object.keys(json), [mistaken ? "greeting" : "message"]);
    assert.equal(json.message, "Hello, Ada!");
  } catch (error) {
    if (!(error instanceof assert.AssertionError)) throw error;
    const plan = variant === "verify" && !tasks.includes(plainTask);
    const finding = { location: "greet.mjs", evidence: "Assertion observed " + JSON.stringify(error.actual),
      expected: "Return " + JSON.stringify(error.expected) + " for the JSON greeting." };
    const findings = plan ? [finding, omission] : [finding];
    log("assertion-failed", { runId, findings, allChecked: true, mistaken });
    return { ...(plan && { decision: composer ? welcome : routine }), result: { destination: plan ? "escalate" : "iterate",
      reason: plan ? omission.evidence : "The JSON greeting assertion failed.", findings,
      checks: ["node greet.mjs --json Ada"] } };
  }
  if (phrase) assert.equal(greetingCommand(checkout, runId, log, "greet.mjs", "--welcome", "Ada"), greeting + "\n");
  // Fall through to the ordinary full Verify checks.
}
