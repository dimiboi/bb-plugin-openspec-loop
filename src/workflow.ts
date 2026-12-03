export const workerSelection = { provider: "codex", model: "gpt-6.2-sol", reasoningLevel: "medium" };

// Inline source is bundled with the server. Stock Workflows resolves file selectors
// against the origin project, which usually does not contain the Loop plugin.
export const workflowSource = String.raw`export const meta = {
  name: "openspec-change-loop",
  description: "Take an agreed OpenSpec change through independent checks and native archive",
  phases: [
    { title: "Propose" }, { title: "Review" }, { title: "Revise" },
    { title: "Apply" }, { title: "Verify" }, { title: "Archive" }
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
    findings, checks: { type: "array", items: text }, evidence: text
  }
};
const skills = { Propose: "openspec-propose", Revise: "openspec-update-change",
  Apply: "openspec-apply-change", Verify: "openspec-verify-change" };
const directions = {
  Propose: "Create the named change and complete its planning artifacts. Call openspec_loop_phase created as soon as the new change directory exists and before populating it.",
  Review: "Read-only independent review. Check the entire plan against the brief, canonical scenarios, strict validation and the scratch native archive assessment.",
  Revise: "Resolve the located findings in the planning artifacts. Preserve every unaffected requirement and scenario.",
  Apply: "Implement the reviewed plan and repair outstanding findings even if all tasks are checked. " +
    "Preserve every reviewed artifact, including proposal.md, design.md, spec deltas, and all task wording. " +
    "The only permitted plan edit is marking an existing checkbox complete in tasks.md by changing [ ] to [x]. " +
    "Record implementation notes, repair details, and test evidence in the phase result. " +
    "If the work requires a plan revision, submit a blocked phase result with the proposed revision for the owner and set planRevision to true before editing the plan.",
  Verify: "Read-only independent verification. Recheck every finding, all tasks, acceptance criteria, implementation and regression checks.",
  Archive: "Follow the single nextAction returned by Archive begin clearance."
};
const { rechecks: savedRechecks, prior: previousResult, ...assignment } = args;
const rechecks = { ...savedRechecks };
async function call(stage, prior) {
  phase(stage);
  const outstanding = stage === "Review" || stage === "Revise" ? rechecks.Review :
    stage === "Apply" || stage === "Verify" ? rechecks.Verify : undefined;
  let action = stage;
  if (stage === "Apply" && (prior?.kind === "findings" || outstanding)) action = "Repair";
  if (stage === "Archive" && args.entry === "reconcile") action = "Inspect";
  const prompt = [
    stage + " " + args.change,
    stage === "Propose" && args.existingProposal ? "Continue the owned proposal in the existing change directory. Inspect and complete its unfinished planning artifacts before independent Review." : directions[stage],
    stage === "Apply" && args.decision ? "Revisit affected completed tasks under the independently reviewed plan. Apply the scoped owner answer and its consequences even when the tracker is fully checked." : "", "Assignment " + JSON.stringify(assignment),
    "Follow the recorded owner answers in order. A newer answer governs where answers conflict.",
    outstanding ? "Outstanding findings and repair evidence for independent recheck " + JSON.stringify(outstanding) : "",
    "Prior evidence " + JSON.stringify(prior),
    "Call openspec_loop_phase begin with handoff, attempt, phase and the effective writable roots or unrestricted policy provided to this worker. Obtain clearance before accessing the change. Wait read-only for binding if pending.",
    skills[stage] ? "After begin clearance resolve " + skills[stage] + " in your installed catalog, open the exact selected source using your normal file or provider resource reader, and follow its instructions for the named change. Report its source identity and digest with action opened before any edits. Missing, unreadable or mismatched source: record a blocked result naming the phase, selected skill and reason before editing." : "",
    "Use the pinned checkout and store. Run commands in the foreground. Report any uncertain process. If a required skill is missing, report blocked before edits.",
    stage === "Archive"
      ? "For run-helper, resolve the installed openspec-loop skill's archive.mjs (read the packaged sibling resource if needed) and run it in the foreground with nextAction.handoff and nextAction.attempt. Once the process settles, call observe. For observe, call openspec_loop_phase observe directly. If an early observe returns a corrective nextAction, follow it in this same call. Submit pending settlement or inspection directly as blocked via bb_workflow_result so the call can settle. On BB 0.51.0 the owning parent reports confirmation after checking Loop status once all writers settle."
      : "Call openspec_loop_phase result and return its accepted verdict verbatim via bb_workflow_result. On owner scope decisions include the question, evidence, consequence and planRevision in the Loop result."
  ].join("\n");
  return await agent(prompt, {
    phase: stage, title: action + ": " + args.change, schema,
    provider: ${JSON.stringify(workerSelection.provider)},
    model: ${JSON.stringify(workerSelection.model)},
    reasoningLevel: ${JSON.stringify(workerSelection.reasoningLevel)}
  });
}
function valid(result, checker, stage) {
  if (!result || !result.evidence.trim()) return false;
  if (result.kind === "blocked") return true;
  if (!checker) return result.kind === "done" && !result.findings.length;
  if (result.kind === "findings") return result.findings.length > 0 &&
    result.findings.every(f => [f.location, f.evidence, f.expected].every(s => s.trim()));
  return result.kind === "clean" && !result.findings.length &&
    (stage !== "Verify" || result.checks.some(s => s.trim()));
}
async function assess(stage, writer, prior) {
  let previous = "";
  let checkerInput = prior;
  for (let round = 1; round <= 8; round++) {
    const verdict = await call(stage, checkerInput);
    if (!valid(verdict, true, stage)) {
      checkerInput = { prior, correction: "Invalid checker verdict. Repeat the full check with located findings or a valid clean result.", verdict };
      continue;
    }
    if (verdict.kind !== "blocked") delete rechecks[stage];
    if (verdict.kind !== "findings") return verdict;
    const key = JSON.stringify([verdict.evidence.split(" ")[0], verdict.findings]);
    if (round === 8 || key === previous) return { kind: "blocked", reason: "Review or repair made insufficient progress", verdict };
    previous = key;
    const repair = await call(writer, verdict);
    if (!valid(repair, false, writer) || repair.kind === "blocked") return { kind: "blocked", repair };
    prior = { verdict, repair };
    checkerInput = prior;
  }
  return { kind: "blocked", reason: "Checker did not produce a valid verdict in eight rounds", prior: checkerInput };
}
if (args.entry === "reconcile") return await call("Archive", args.intent);
let prior = { decision: args.decision || null, prior: previousResult || null };
if (args.entry === "revise") {
  prior = await call("Revise", prior);
  if (!valid(prior, false, "Revise") || prior.kind === "blocked") return { kind: "blocked", prior };
}
if (args.entry === "propose") {
  prior = await call("Propose", prior);
  if (!valid(prior, false, "Propose") || prior.kind === "blocked") return { kind: "blocked", prior };
}
const review = await assess("Review", "Revise", prior);
if (review.kind !== "clean") return review;
const applied = await call("Apply", review);
if (!valid(applied, false, "Apply") || applied.kind === "blocked") return { kind: "blocked", applied };
const verified = await assess("Verify", "Apply", applied);
if (verified.kind !== "clean") return verified;
return await call("Archive", verified);
`;
