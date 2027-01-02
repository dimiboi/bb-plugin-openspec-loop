import type { Phase } from "./phases.ts";
import { phaseSkills } from "./phase-skills.ts";
import type { Submission } from "./handoffs.ts";

const reviewDirectionParts = [
  "Read-only independent review. Independently check the entire plan against the applicable canonical requirements and scenarios and for consistency among the proposal, design, spec deltas and tasks. ",
  "Use the native assessment from this call's begin clearance for strict validation and isolated native archive, and address any clearance findings. ",
  "Run any agreed additional check whose expected result the clearance assessment does not establish. ",
  "Return destination next with zero findings when the plan is acceptable, iterate with located findings when it needs revision, and escalate when the change needs authority, an owner decision, or cannot be assessed. ",
  "Report as findings any tracked task that requires Apply to edit planning artifacts (proposal, design, spec deltas or task wording) beyond marking its checkbox complete, with the expected correction that Apply reports the result in its phase result. ",
  "Report as findings any tracked task whose acceptance needs the change to be archived first, with the expected correction to sequence the work so the check passes before archive or move it to the plan's workflow follow-up.",
];

const beginInstructions = "Call openspec_loop_phase begin with handoff, attempt and phase. Obtain clearance before accessing the change. Wait read-only if pending. Successful begin supplies the pinned workspace, selected skill, prior accepted outcomes, owner answers and any pending revision. Read each human response and the parent's interpretation together. Preserve unaffected criteria and refer ambiguity to the parent before acting. Resolve outcome references to acceptanceId when present, otherwise to call in accepted.";

const preparedScopeInstructions = "When begin supplies an original brief, check the plan against its agreed outcome, constraints and acceptance criteria. " +
  "Use the recorded owner answers in order. The latest authorized direction governs where it changes the brief or an earlier answer. Preserve unaffected criteria. " +
  "Cite the affected artifact path and section and paraphrase only the applicable scope. Omit the raw brief and verbatim excerpts from results (including reasons, findings and checks), decision requests and their evidence, and diagnostics.";

const finishInstructions = "Never end a turn before calling openspec_loop_phase with your result. Split a command that cannot finish within the foreground limit into smaller foreground commands, or wait for it inside this same call. Stop a command you cannot wait for, then return escalate naming it. If the phase result returns a correction, follow it and submit again in this same call.";

const resultInstructions = "Submit your complete reason, findings and checks with openspec_loop_phase result and destination next, iterate or escalate. Use next to advance to the fixed next phase, iterate only from Review or Verify to send findings to the fixed corrective phase and be checked again, and escalate to end the run for the parent. Only with escalate, you may include a decision with kind routine, scope or permission, question, evidence, consequence and planRevision. Use routine for an omitted case under agreed reconnect behavior or another in-scope clarification. Use scope for a choice between different reconnect behaviors, changed criteria, uncertain intent, consequential choices or new authority. Either kind may propose planRevision: true for an artifact correction or false for clarification. Keep native permission in BB with planRevision: false. Escalate before any unauthorized action. Loop records the result itself";

const testPreparation = "Before testing, select and verify the repository-declared runtime when pinned, including the version child processes resolve, and check that required dependencies are usable in the actual test environment. " +
  "Run a relevant focused regression, direct reproduction, or targeted packaged case before starting an expensive test matrix when the focused check can expose a candidate defect. " +
  "Do not install into, reconfigure or otherwise change the owner's running applications, installed plugins or user configuration. " +
  "Make live checks on an isolated instance that you start and stop yourself. If no isolated instance can provide the observation, return escalate naming the check and leave the owner's environment unchanged.";
const planningRules = "Plan within Loop's phase rules: no tracked task may require Apply to edit planning artifacts (proposal, design, spec deltas or task wording) beyond marking its checkbox complete, " +
  "and no tracked task may need the change archived first. Put work that can happen only after archive in the plan's workflow follow-up, outside the tracked tasks.";
const directions = {
  Review: reviewDirectionParts.join(""),
  Revise: "Revise the planning artifacts for the authorized correction and located plan findings. Preserve implementation and canonical specs. Preserve every unaffected requirement and scenario. " +
    "When the finding offers alternatives, choose one that keeps the approved plan's named acceptance criteria. " +
    "Return next when the revision is complete, or escalate if the change needs new authority or a human decision. " + planningRules,
  Apply: "Implement the reviewed plan and repair outstanding findings even if all tasks are checked. Inspect the existing patch and revisit affected completed work against the cleared criteria. " +
    "Preserve every reviewed artifact, including proposal.md, design.md, spec deltas, and all task wording. " +
    "The only permitted plan edit is marking an existing checkbox complete in tasks.md by changing [ ] to [x]. " +
    "Record implementation notes, repair details, and test evidence in the phase result. " +
    "Return next when implementation is complete, or escalate if the work requires a plan change, new authority, or a human decision before editing the plan. " +
    "Prefer available provider-native file-editing tools for authorized writes, and run checks separately in the foreground using direct commands or existing helpers. " +
    testPreparation,
  Verify: "Read-only independent verification. Recheck every finding, all tasks, acceptance criteria, implementation and regression checks. " +
    testPreparation + " " +
    "Return next with zero findings only when the candidate is accepted, iterate with findings only for repairs under the reviewed plan and existing authority. Return escalate for a plan correction or more authority even alongside a reproduced defect or unmet requirement despite passing tests. Include the issue and required decision. " +
    "If a check exposes a defect that prevents acceptance, report all actionable failures already established by that check together. " +
    "In either case include every established finding together. Give the location, reproduction evidence, and expected correction for each finding. Submit promptly once your commands settle. " +
    "Do not expand the investigation merely to collect more findings. Skip the remaining expensive checks on that candidate. " +
    "If an unmet test prerequisite prevents you from verifying the candidate or establishing a candidate defect, return escalate and identify the prerequisite and affected checks. " +
    "Before returning next, run all agreed final checks on the final candidate and record their results, even if an earlier worker ran them.",
  Archive: "Follow the single nextAction returned by Archive begin clearance. For end-call, end the turn immediately. For run-helper, run the foreground helper at most once. If it succeeds, end the turn. If the helper fails, call openspec_loop_phase result with destination escalate and the exact available diagnostic and exit code or signal in reason, then end the turn. The owning parent checks Loop status for closeout after writer settlement."
};
const repairGuidance = "Reproduce the reported failure and trace it to the code that owns the decision. Check its direct callers for the same failure under the same rule. " +
  "Fix demonstrated related defects together and verify both the failing and normal success paths. " +
  "Stay within the approved scope. Avoid speculative fixes, unrelated refactoring and exhaustive edge-case exploration.";
export const repairTitle = (change: string) => "Repair: " + change;

export function assignmentTitle(args: Submission, phase: Phase) {
  return phase === "Apply" && args.rechecks?.Verify ? repairTitle(args.change) : phase + ": " + args.change;
}

export function phaseAssignment(args: Submission, phase: Phase) {
  const skill = phase === "Revise" || phase === "Apply" || phase === "Verify" ? phaseSkills[phase] : undefined;
  return [
    phase + " " + args.change,
    directions[phase],
    (phase === "Review" || phase === "Revise") && preparedScopeInstructions,
    phase === "Apply" && args.rechecks?.Verify && repairGuidance,
    args.interrupted && phase === "Review" &&
      "Compare the live plan, task checkboxes and implementation diff against interrupted.trusted and the write grant in clearance. Return next only for understood, in-scope effects. Return escalate for uncertain or unauthorized effects.",
    args.interrupted && (phase === "Revise" || phase === "Apply") &&
      "Before editing, inspect the existing diff and checked tasks against the plan and outstanding findings. Verify or redo partial work within your authority. A checked box alone proves nothing. Escalate uncertain or unauthorized effects.",
    "Assignment " + JSON.stringify({ handoff: args.handoff, attempt: args.attempt, change: args.change }),
    beginInstructions,
    "If begin is refused, end the turn without phase work or a phase result.",
    skill && "After begin clearance call openspec_loop_phase with action: opened. Loop checks the installed " + skill +
      " source against its pin and returns its content as skill.content. Do no phase work or edits until opened returns accepted: true. Follow that content for the named change. If opened is refused, return escalate naming the phase, selected skill and reason before editing.",
    "Use the pinned checkout and store. Run commands in the foreground.",
    phase !== "Archive" && finishInstructions,
    phase !== "Archive" && resultInstructions + ".",
  ].filter(Boolean).join("\n");
}
