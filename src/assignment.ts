import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Evidence } from "./host-contract.ts";
import { phaseSkills, type SkillSelection } from "./phase-skills.ts";
import { phaseFindings, type Attempt, type Finding, type Phase, type Role, type Run } from "./runs.ts";

export const roles: Record<Phase, Role> = {
  propose: "author", revise: "author", review: "reviewer",
  apply: "implementer", verify: "verifier", sync: "implementer", archive: "implementer",
};
export const checking = (phase: Phase) => phase === "review" || phase === "verify";
export const attemptMarker = (attempt: Attempt) => `[openspec-loop assignment ${attempt.id} generation ${attempt.generation}]`;
const taskText: Record<Phase, string> = {
  propose: "Only create or finish artifacts under the change directory. If it is absent, run the OpenSpec new change command first, then call proposal_created immediately to record the creation before writing any artifacts. For a confirmed partial proposal, use current OpenSpec status and instructions, retain finished artifacts, and fill only what is missing. Follow the current status and instructions until the CLI reports isPlanningComplete=true. Include any still-required design artifact even for a small change, then validate strictly.",
  review: "Independently review the artifacts against the owner's brief, actual code, and baseline specs. Report all actionable findings with location, expected behavior, and evidence, or explicitly report a clean verdict. Read-only.",
  revise: "Use the original recorded owner instruction authorizing the in-scope revision. Address the full findings, keep prior work, and strictly validate the plan. Writes are confined to the change's planning artifacts.",
  apply: "Implement the reviewed plan. Mark existing task checkboxes as work completes. Even with all tasks checked, repair every outstanding in-scope verification finding. Keep the reviewed task text intact. Report repairs and regression checks in the worker result. Before changing an acceptance criterion, return kind blocked with the proposed revision and decision.planRevision=true. For other repair decisions set decision.planRevision=false.",
  verify: "Independently inspect the actual checkout, agreed scope, artifacts, baseline specs, implementation, and verification evidence. Recheck each outstanding finding against the repaired checkout as well as the full implementation. Report actionable findings with location, expected behavior and evidence, or explicitly report a clean verdict with the checks performed. Read-only.",
  sync: "Apply only the specifically authorized pending main-spec updates, and validate the resulting main specs.",
  archive: "Run the provided OpenSpec archive command with normal validation. Sync has already been verified. The owner has authorized routine archive under the recorded scope.",
};

export const workerInstructions = [
  "This thread is a scoped OpenSpec Loop worker. Use only the current assignment. A missing, stale or fenced assignment permits no writes. If its selected skill is unavailable, report the blocker before editing.",
  "Before any write in this turn, call openspec_loop_worker with action begin and the run and attempt IDs. In the roots array, include the effective writable roots from the provider permissions supplied to this turn. Set unrestricted only if the effective policy grants full access. Never infer write access from the operating-system user. If the policy cannot be established, report a blocker.",
  "Wait for permission from that tool. When denied, perform no write. Always run write-capable commands in the foreground, wait for all commands to settle, and report every known live or uncertain subprocess. Use the format pid:<number> followed by a description when the host PID is known.",
  "If Stop fences this assignment, report any remaining processes with action settlement and liveProcesses before returning. This reports activity only and grants no permission to work.",
  "Report actions outside this assignment before attempting them, even when your permissions would allow them. Use action result and kind blocked when owner input is needed. Pass decision with the three fields question, evidence, and consequence. If the provider sends decision as text, pass raw JSON text starting with { and ending with }. An answer already recorded below resolves that exact matter. The requested changes are authorized only for the current phase. Submit the outcome through openspec_loop_worker and return. The coordinator dispatches the next phase.",
].join("\n");

export function assignmentInput(attempt: Attempt) {
  const { input: text, skill } = attempt;
  const start = skill ? text.indexOf(`/${skill.name} `) : 0;
  const mentions = skill ? [{
    start, end: start + skill.name.length + 1,
    resource: { kind: "command" as const, source: "skill" as const, trigger: "/" as const,
      name: skill.name, label: skill.name, origin: skill.origin, argumentHint: skill.argumentHint },
  }] : [];
  return [{ type: "text" as const, text, mentions }];
}

const findingsParagraph = (findings: Finding[]) => `Findings: ${JSON.stringify(findings)}`;

export function receivedRepairs(attempt: Attempt, findings: Finding[] | undefined) {
  // The persisted input is the dispatch receipt, including for pre-upgrade turns.
  return !findings?.length || attempt.input.split("\n\n").includes(findingsParagraph(findings));
}

export function assignment(run: Run, before: Evidence, skill?: SkillSelection): Attempt {
  if (skill && skill.name !== phaseSkills[run.phase]) throw new Error(`Invalid skill for ${run.phase}.`);
  const attempt: Attempt = {
    id: randomUUID(), generation: run.generation, runId: run.id, phase: run.phase,
    role: roles[run.phase], state: "intent", input: "", skill, before, createdAt: Date.now(),
  };
  const scope = {
    run: run.id, attempt: attempt.id, change: run.request.change, brief: run.request.brief,
    provider: run.providerId, ...run.workspace,
  };
  const findings = phaseFindings(run);
  const writer = !checking(run.phase);
  const store = run.workspace.store;
  attempt.input = [
    ...(skill ? [`/${skill.name} ${run.request.change}`] : []),
    attemptMarker(attempt),
    `OpenSpec Loop phase: ${run.phase}. Pinned assignment: ${JSON.stringify(scope)}.`,
    store ? `Keep --store ${JSON.stringify(store)} on every scoped OpenSpec operation. Use the pinned checkout as the working directory.` : "Use the pinned checkout as the OpenSpec working directory.",
    ...(run.handoff ? ["Obtain successful begin clearance before reading the existing plan. If clearance is denied, stop."] : []),
    ...(run.request.fromExistingPlan ? ["Read the agreed scope and acceptance criteria in the pinned plan and honor the owner’s instruction in the brief."] : []),
    taskText[run.phase],
    ...(!writer && run.checkerCorrection ? [run.checkerCorrection] : []),
    writer ? "Call begin and obtain write clearance before following the skill. Submit the outcome with result." :
      "Call begin, keep this turn read-only, and submit the verdict with result.",
    ...(run.proposeReceipt && run.phase === "propose" ? ["The coordinator confirmed the existing partial proposal's provenance. Use the existing artifacts."] : []),
    ...(run.reopenTasks && run.phase === "revise" ? [
      "The reviewed plan changed after Apply. Compare the prior approved tasks and plan with the revision. Reopen changed tasks and tasks that depend on them. Reopen all previously completed task checkboxes when the affected work cannot be isolated. If you isolated the work, report reopenedTasks with current tasks.md line numbers and a rationale explaining the affected work and its dependents.",
      `Tasks from the previous plan review: ${JSON.stringify(run.approvedTasks ?? [])}`,
    ] : []),
    ...(run.reopenedTasks && run.phase === "review" ? [
      `Verify the proposed revalidation set against the plan before clearing Review: ${JSON.stringify(run.reopenedTasks)}. Report a finding if further tasks should be reopened.`,
    ] : []),
    ...(findings?.length ? [findingsParagraph(findings)] : []),
    ...(run.previousDecision ? [`Owner decision: ${run.previousDecision}`] : []),
    ...(run.resolvedDecisions?.length ? ["Apply these owner decisions in order. A newer answer governs where decisions conflict.",
      `Owner scope decisions: ${JSON.stringify(run.resolvedDecisions.map(({ question, answer, evidence, consequence, planRevision }) => ({ question, answer, evidence, consequence, planRevision })))}`] : []),
    ...(run.nativeDecisionNotice ? [run.nativeDecisionNotice] : []),
    ...(run.phase === "sync" ? [
      `Authorized list of main-spec files requiring Sync: ${JSON.stringify(run.syncPlan?.updates.filter(({ path }) => run.pendingSync?.includes(path)).map(({ path, delta }) => ({ path, delta })))}.`,
      "Call sync_file separately for each authorized path after clearance. Run the returned command verbatim in your worker terminal when provided. The command rechecks verification evidence and the recorded main-spec baseline, and handles an already synchronized file or an authorized retirement. Perform main-spec writes only through these commands. If any command reports drift or fails, stop Sync and report the blocker.",
    ] : []),
    ...(run.phase === "archive" ? [
      "Call archive_ready for the setup command and run it verbatim in the pinned checkout. After successful setup, call archive_claim through the native openspec_loop_worker tool. Submit the returned command once as your next foreground shell action in the same cleared turn. Use normal BB approval and permissions. Discard the command if Stop is observed or the turn ends. Call archive_settled through the same native tool after confirming the OpenSpec child exited or never started. A launcher exit after interruption is insufficient. Report any known or uncertain live processes with the result or outgoing Stop settlement.",
    ] : []),
    ...(run.phase === "propose" && !run.proposeReceipt ? [`Creation command: openspec new change ${run.request.change}${store ? ` --store ${store}` : ""}`] : []),
  ].join("\n\n");
  return attempt;
}

const finding = z.object({
  location: z.string().min(1).max(1000),
  expected: z.string().min(1).max(2000),
  evidence: z.string().min(1).max(3000),
});
const decisionSchema = z.object({
  planRevision: z.boolean().optional().describe("For Apply decisions, whether the owner is being asked to revise the reviewed plan"),
  question: z.string().min(1).max(2000), evidence: z.string().min(1).max(5000), consequence: z.string().min(1).max(3000),
});

export function parseWorkerDecision(input: z.infer<typeof decisionSchema> | string | undefined) {
  if (input === undefined) return undefined;
  let value: unknown = input;
  // Claude Code can wrap a JSON string argument in one extra layer of quotes.
  for (let layer = 0; layer < 2 && typeof value === "string"; layer++) value = JSON.parse(value) as unknown;
  return decisionSchema.parse(value);
}

export const workerParameters = z.object({
  run: z.uuid(),
  attempt: z.uuid(),
  action: z.enum(["begin", "proposal_created", "sync_file", "archive_ready", "archive_claim", "archive_settled", "result", "settlement"]),
  roots: z.array(z.string()).max(100).optional().describe("Effective writable roots for begin"),
  unrestricted: z.boolean().optional(),
  path: z.string().min(1).max(3000).optional().describe("Authorized main-spec path for sync_file"),
  kind: z.enum(["done", "clean", "findings", "blocked"]).optional().describe("Outcome required for result"),
  checks: z.array(z.string().min(1).max(2000)).max(30).default([]),
  findings: z.array(finding).max(30).default([]),
  reopenedTasks: z.object({ lines: z.array(z.number().int().positive()).min(1).max(200), rationale: z.string().min(1).max(6000) }).optional(),
  liveProcesses: z.array(z.string().min(1).max(1000)).max(30).default([]),
  decision: z.union([decisionSchema, z.string().max(64_000)]).optional()
    .describe("Owner decision with question, evidence and consequence, as an object or JSON string"),
});
