// Inline source is bundled with the server. Stock Workflows resolves file selectors
// against the origin project, which usually does not contain the Loop plugin.
export const workflowSource = String.raw`export const meta = {
  name: "openspec-change-loop",
  description: "Take an agreed OpenSpec change through independent checks and native archive",
  phases: [
    { title: "Review" }, { title: "Revise" }, { title: "Apply" }, { title: "Verify" }, { title: "Archive" }
  ]
};
const text = { type: "string", minLength: 1 };
const findings = { type: "array", items: {
  type: "object", additionalProperties: false, required: ["location", "evidence", "expected"],
  properties: { location: text, evidence: text, expected: text }
} };
const schema = {
  type: "object", additionalProperties: false,
  required: ["kind", "findings", "checks", "evidence"],
  properties: {
    kind: { enum: ["done", "clean", "findings", "blocked"] },
    findings, checks: { type: "array", items: text }, evidence: text,
    retryable: { type: "boolean" }, reroute: { enum: ["revise"] },
    scope: { enum: ["within-scope", "beyond-scope"] }, scopeReason: text
  }
};
const archiveSchema = {
  ...schema,
  properties: { ...schema.properties, kind: { enum: ["awaiting-writer-settlement", "blocked"] } }
};
// One required field carries both version and retry semantics. A worker denied
// before acceptance reports unrecorded with its reason; that grants no authority.
const stepSchema = { type: "object", additionalProperties: false, required: ["receipt"],
  properties: { receipt: { type: "string", minLength: 1, maxLength: 96 }, reason: text }
};
// A full run pinned to receipt-v1 gets only Loop's compact receipt back from each call. Loop keeps the verdict;
// the typed fields are the only routing input. A worker denied clearance reports unrecorded with its reason.
const receiptSchema = { type: "object", additionalProperties: false, required: ["receipt", "kind"],
  properties: { receipt: { type: "string", minLength: 1, maxLength: 96 },
    kind: { enum: ["done", "clean", "findings", "blocked"] },
    retryable: { type: "boolean" }, reroute: { enum: ["revise"] }, stop: { type: "boolean" }, reason: text }
};
const skills = { Revise: "openspec-update-change",
  Apply: "openspec-apply-change", Verify: "openspec-verify-change" };
const testPreparation = "Before testing, select and verify the repository-declared runtime when pinned, including the version child processes resolve, and check that required dependencies are usable in the actual test environment. " +
  "Run a relevant focused regression, direct reproduction, or targeted stock case before starting an expensive test matrix when the focused check can expose a candidate defect. " +
  "Do not install into, reconfigure or otherwise change the owner's running applications, installed plugins or user configuration. " +
  "Make live checks on an isolated instance that you start and stop yourself. If no isolated instance can provide the observation, report blocked naming the check and leave the owner's environment unchanged. " +
  "Archive changes the canonical specs, so a check that reads them, such as documentation coverage of spec requirements, can pass now and fail after archive. " +
  "Also run each such check on the archived result: copy the checkout, and the planning root when it is separate, to a scratch directory outside them, run openspec archive for the change there, run the check in the copy, then delete the copy. A failure there counts like any other failing check.";
const planningRules = "Plan within Loop's phase rules: no tracked task may require Apply to edit planning artifacts (proposal, design, spec deltas or task wording) beyond marking its checkbox complete, " +
  "and no tracked task may need the change archived first. Put work that can happen only after archive in the plan's workflow follow-up, outside the tracked tasks.";
const evidenceNote = "Results kept only in the Accepted evidence record are not missing evidence; do not report their absence from the planning artifacts.";
const scopeCriteria = "Measure the revision against the approved proposal (its Why and What Changes, plus acceptance criteria named in the design or tasks) and the recorded owner answers. " +
  "Owner constraints count only where the approved plan or a recorded owner answer states them. " +
  "A revision is beyond-scope when a named acceptance criterion changes, a requirement the approved proposal covers is added or dropped, the write scope widens, or it contradicts a recorded owner answer. " +
  "When unsure, report beyond-scope and state what is unclear.";
const directions = {
  Review: "Read-only independent review. Independently check the entire plan against the applicable canonical requirements and scenarios and for consistency among the proposal, design, spec deltas and tasks. " +
    "Use the native assessment from this call's begin clearance for strict validation and isolated native archive, and address any clearance findings. " +
    "Run any agreed additional check whose expected result the clearance assessment does not establish. " +
    "Loop checks input freshness and repeats its native assessment when recording a non-blocked Review result. " +
    "Report as findings any tracked task that requires Apply to edit planning artifacts (proposal, design, spec deltas or task wording) beyond marking its checkbox complete, with the expected correction that Apply reports the result in its phase result. " +
    "Report as findings any tracked task whose acceptance needs the change to be archived first, with the expected correction to sequence the work so the check passes before archive or move it to the plan's workflow follow-up. " +
    "When this Review follows a plan revision, a clean verdict must also set scope to within-scope or beyond-scope and give scopeReason. " + scopeCriteria + " " + evidenceNote,
  Revise: "Resolve the located findings in the planning artifacts. Preserve every unaffected requirement and scenario. " +
    "When the finding offers alternatives, choose one that keeps the approved plan's named acceptance criteria. " +
    "For an observed plan edit, keep, rewrite or undo it, and say which in the result. " + planningRules + " " + evidenceNote,
  Apply: "Implement the reviewed plan and repair outstanding findings even if all tasks are checked. " +
    "Preserve every reviewed artifact, including proposal.md, design.md, spec deltas, and all task wording. " +
    "The only permitted plan edit is marking an existing checkbox complete in tasks.md by changing [ ] to [x]. " +
    "Record implementation notes, repair details, and test evidence in the phase result. " +
    "If the work requires a plan revision, submit a blocked phase result with the proposed revision and set planRevision to true before editing the plan; Loop routes the request. " +
    testPreparation,
  Verify: "Read-only independent verification. Recheck every finding, all tasks, acceptance criteria, implementation and regression checks. " +
    testPreparation + " " +
    "If you reproduce a defect that prevents acceptance, promptly submit findings with the location, reproduction evidence, and expected correction once your commands settle. Skip the remaining expensive checks on that candidate. " +
    "If an unmet test prerequisite prevents you from verifying the candidate or establishing a candidate defect, return blocked and identify the prerequisite and affected checks. " +
    "Before returning clean, run all agreed final checks on the final candidate and record their results, even if an earlier worker ran them.",
  Archive: "Follow the single nextAction returned by Archive begin clearance."
};
// A Review, Revise or Apply call ended without an accepted result: its edits and checked boxes stay untrusted until a writer accounts for them.
const interruptedReview = "An earlier writer was interrupted before it returned a result; the assignment names its phase, call, worker and last write grant. " +
  "Its edits and checked tasks are untrusted. Compare the live plan, task checkboxes and implementation diff with the last trusted inputs, the snapshot named interrupted.trusted in the assignment, and the write grant history. " +
  "Set scope and scopeReason on every non-blocked result: within-scope only when every change stays inside the approved plan and its authority and its effects are understood, otherwise beyond-scope with the reason. " +
  "List checked tasks you cannot verify in evidence, not as findings: the next writer verifies or redoes them.";
const interruptedWriter = "An earlier writer was interrupted. Before editing, inspect the existing diff and checked tasks against tasks.md and the findings. " +
  "Verify or redo any partial work. Do not rely on a checkbox you did not verify.";
const { rechecks: savedRechecks, prior: previousResult, phaseModels, evidence: evidenceRecord, ...assignment } = args;
let interrupted = args.interrupted;
const receipts = args.resultTransport === "receipt-v1";
const rechecks = { ...savedRechecks };
let revised = false;
const retried = { Review: true, Revise: true, Apply: true, Verify: true };
const reason = error => String((error && error.message) || error);
// A pinned recovery policy defers a failed call whose stock error names exactly one transport token.
// ETIMEDOUT and unexplained timeouts never qualify. Loop reconfirms the attribution from the worker's events.
function transportSignal(message) {
  if (!args.recovery || /^(Structured output failed|Could not handle worker result)/.test(message)) return undefined;
  const found = ["ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED"].filter(token => new RegExp("(?<![A-Za-z0-9_])" + token + "(?![A-Za-z0-9_])").test(message));
  return found.length === 1 ? found[0] : undefined;
}
async function call(stage, prior) {
  phase(stage);
  if (stage === "Revise") revised = true;
  const outstanding = stage === "Review" || stage === "Revise" ? rechecks.Review :
    stage === "Apply" || stage === "Verify" ? rechecks.Verify : undefined;
  const carried = interrupted;
  if (stage === "Apply") interrupted = undefined;
  let action = stage;
  if (stage === "Apply" && (prior?.kind === "findings" || outstanding)) action = "Repair";
  if (stage === "Archive" && args.entry === "reconcile") action = "Inspect";
  const acknowledge = args.resultTransport === "ack-v1" && args.step === stage && stage !== "Archive";
  const relayed = receipts && stage !== "Archive";
  const prompt = note => [
    stage + " " + args.change,
    directions[stage],
    stage === "Apply" && (args.decision || args.revision || args.revisionId || revised) ? "Revisit affected completed tasks under the independently reviewed plan. Apply the scoped owner answer or the reviewed plan revision and its consequences even when the tracker is fully checked." : "",
    carried && stage === "Review" ? interruptedReview : "",
    carried && stage === "Apply" ? interruptedWriter : "",
    "Assignment " + JSON.stringify(assignment),
    "Follow the recorded owner answers in order. A newer answer governs where answers conflict.",
    outstanding ? "Outstanding findings and repair evidence for independent recheck " + JSON.stringify(outstanding) : "",
    "Prior evidence " + JSON.stringify(prior),
    "Accepted evidence record " + JSON.stringify(evidenceRecord || {}),
    note || "",
    "Call openspec_loop_phase begin with handoff, attempt and phase, your working folder, which is the pinned checkout, and every additional writable folder you were given, such as a registered store's folder, as roots. Pass unrestricted: true only when your permission policy has no folder limit. Obtain clearance before accessing the change. Wait read-only for binding if pending.",
    relayed
      ? 'If openspec_loop_phase begin clearance is refused, stop without editing any file and submit {receipt:"unrecorded",kind:"blocked",reason:<exact refusal error>} via bb_workflow_result.'
      : acknowledge
      ? 'If openspec_loop_phase begin clearance is refused, stop without editing any file and submit {receipt:"unrecorded",reason:<exact refusal error>} via bb_workflow_result.'
      : "If openspec_loop_phase begin clearance is refused, stop without editing any file and return blocked with the exact refusal error.",
    skills[stage] ? "After begin clearance resolve " + skills[stage] + " in your installed catalog and read the exact selected skill source bytes using your normal file or provider resource reader. Compute the lowercase SHA-256 digest of those exact bytes. Call openspec_loop_phase with action: opened, source: the selected skill.path, and digest: the computed digest. If accepted is false and a correction is returned, supply its missing fields and retry opened in this same worker and call. Do no phase work or edits until opened returns accepted: true; then follow the skill's instructions for the named change. Missing, unreadable or mismatched source: record a blocked result naming the phase, selected skill and reason before editing." : "",
    "Use the pinned checkout and store. Run commands in the foreground. Report any uncertain process. If a required skill is missing, report blocked before edits.",
    stage === "Archive" ? "" : "Never end a turn before submitting the workflow result. Split a command that cannot finish within the foreground limit into smaller foreground commands, or wait for it inside this same call. Stop a command you cannot wait for, then report blocked and name it. If the phase result returns a correction, follow it and submit again in this same call.",
    stage === "Archive"
      ? "For run-helper, resolve the installed openspec-loop skill's archive.mjs (read the packaged sibling resource if needed) and run it in the foreground with nextAction.handoff and nextAction.attempt. If the helper fails, submit a blocked bb_workflow_result with its exact available diagnostic and exit code or signal in evidence, or return the exact stock execution error. End the call without observing or launching the helper again. After helper success, or directly for observe, call openspec_loop_phase observe. If an early observe returns a corrective nextAction, follow it in this same call. Forward the returned workflowResult verbatim as the bb_workflow_result value without calling Loop phase result. The owning parent checks Loop status for closeout after writer settlement."
      : relayed
        ? "Submit your complete findings, checks, evidence and any scope classification with openspec_loop_phase result. On owner scope decisions include the question, evidence, consequence and planRevision. Loop saves the full verdict and returns a compact workflowResult receipt with its routing fields. Pass only that returned workflowResult object, unchanged, to bb_workflow_result; never copy, shorten or restate the verdict. The begin clearance delivers the original accepted evidence, outstanding rechecks and owner answers for this call; the prior values in this prompt are only routing summaries."
      : acknowledge
        ? "Submit your complete findings, checks, evidence and any scope classification with openspec_loop_phase result. On owner scope decisions include the question, evidence, consequence and planRevision. Loop saves the full verdict and returns a compact workflowResult acknowledgement. Pass only that returned workflowResult object to bb_workflow_result."
        : "Call openspec_loop_phase result and return its accepted verdict verbatim via bb_workflow_result. On owner scope decisions include the question, evidence, consequence and planRevision in the Loop result."
  ].filter(Boolean).join("\n");
  const selection = phaseModels[stage];
  const options = {
    phase: stage, title: action + ": " + args.change, schema: stage === "Archive" ? archiveSchema : relayed ? receiptSchema : acknowledge ? stepSchema : schema,
    provider: selection.provider, model: selection.model, reasoningLevel: selection.reasoningLevel
  };
  if (!retried[stage]) return await agent(prompt(), options);
  let first;
  try {
    first = await agent(prompt(), options);
  } catch (error) {
    const earlier = reason(error);
    const signal = transportSignal(earlier);
    if (signal) return { kind: "blocked", findings: [], checks: [], infrastructure: { signal, stage: action },
      evidence: "Infrastructure failure deferred under the recovery policy: the " + action + " call failed in stock with " + signal + ". No retry worker started. Stock error: " + earlier };
    try {
      return await agent(prompt("This is the one automatic retry of the earlier " + action + " call for this step, which failed in stock with: " + earlier +
        ". Redo the call with a fresh start. Check the workspace for partial changes from the failed worker before you rely on it."), options);
    } catch (second) {
      throw new Error("Retry of the " + action + " call failed. First stock error: " + earlier + ". Retry stock error: " + reason(second));
    }
  }
  if (first && ((first.kind === "blocked" && first.retryable === true) ||
      (acknowledge && typeof first.receipt === "string" && first.receipt.startsWith("loop-retry-v1:"))))
    return await agent(prompt("This is the one automatic retry of the earlier " + action + " call for this step, which reported blocked. Its report: " + JSON.stringify(first) +
      ". Begin clearance includes Loop's accepted evidence for that report. Redo the call with a fresh start; report blocked again only if you cannot work around the block."), options);
  return first;
}
function valid(result, checker, stage) {
  if (receipts) return !!result && typeof result.receipt === "string" && result.receipt !== "unrecorded" &&
    (result.kind === "blocked" || (checker ? result.kind === "clean" || result.kind === "findings" : result.kind === "done"));
  if (!result || !result.evidence.trim()) return false;
  if (result.kind === "blocked") return true;
  if (!checker) return result.kind === "done" && !result.findings.length;
  if (result.kind === "findings") return result.findings.length > 0 &&
    result.findings.every(f => [f.location, f.evidence, f.expected].every(s => s.trim()));
  return result.kind === "clean" && !result.findings.length &&
    (stage !== "Verify" || result.checks.some(s => s.trim()));
}
// Loop marks an accepted blocked Apply verdict with reroute when it recorded an automatic plan revision for it.
// outstanding: Verify findings a repair round is fixing; they must survive a reroute through Revise and Review.
async function applying(prior, outstanding) {
  let applied = await call("Apply", prior);
  if ((args.coordinatorVersion === 1 || receipts) && applied?.reroute === "revise") return applied;
  while (valid(applied, false, "Apply") && applied.kind === "blocked" && applied.reroute === "revise") {
    const revision = { finding: applied.evidence };
    const revisedPlan = await call("Revise", { decision: args.decision || null, revision, prior: outstanding ? { verdict: outstanding, applied } : applied });
    if (!valid(revisedPlan, false, "Revise") || revisedPlan.kind === "blocked") return { kind: "blocked", prior: revisedPlan };
    const reviewed = await assess("Review", "Revise", { decision: args.decision || null, revision, prior: revisedPlan });
    if (reviewed.kind !== "clean") return reviewed;
    applied = await call("Apply", outstanding ? { verdict: outstanding, review: reviewed } : reviewed);
  }
  return applied;
}
async function assess(stage, writer, prior) {
  let previous = "";
  let checkerInput = prior;
  for (let round = 1; round <= 8; round++) {
    const verdict = await call(stage, checkerInput);
    if (!valid(verdict, true, stage)) {
      if (receipts) return { kind: "blocked", reason: "Loop recorded no " + stage + " result for this call", verdict };
      checkerInput = { prior, correction: "Invalid checker verdict. Repeat the full check with located findings or a valid clean result.", verdict };
      continue;
    }
    if (verdict.kind !== "blocked") delete rechecks[stage];
    if (verdict.kind !== "findings") return verdict;
    // Loop's typed stop decision replaces any comparison of the worker's wording.
    const key = receipts ? "" : JSON.stringify([verdict.evidence.split(" ")[0], verdict.findings]);
    if (round === 8 || (receipts ? verdict.stop === true : key === previous)) return { kind: "blocked", reason: "Review or repair made insufficient progress", verdict };
    previous = key;
    const repair = writer === "Apply" ? await applying(verdict, verdict) : await call(writer, verdict);
    if (!valid(repair, false, writer) || repair.kind === "blocked") return { kind: "blocked", repair };
    prior = { verdict, repair };
    checkerInput = prior;
  }
  return { kind: "blocked", reason: "Checker did not produce a valid verdict in eight rounds", prior: checkerInput };
}
if (args.step) return await call(args.step, { decision: args.decision || null, revision: args.revision || null, prior: previousResult || null });
if (args.entry === "reconcile") return await call("Archive", args.intent);
if (args.entry === "verify") {
  const verified = await assess("Verify", "Apply", previousResult);
  if (verified.kind !== "clean") return verified;
  return await call("Archive", verified);
}
let prior = { decision: args.decision || null, revision: args.revision || null, prior: previousResult || null };
if (args.entry === "revise") {
  prior = await call("Revise", prior);
  if (!valid(prior, false, "Revise") || prior.kind === "blocked") return { kind: "blocked", prior };
}
const review = await assess("Review", "Revise", prior);
if (review.kind !== "clean") return review;
const applied = await applying(review);
if (!valid(applied, false, "Apply") || applied.kind === "blocked") return { kind: "blocked", applied };
const verified = await assess("Verify", "Apply", applied);
if (verified.kind !== "clean") return verified;
return await call("Archive", verified);
`;
