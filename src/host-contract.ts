import { defineRpcContract } from "@get-bb/plugin-sdk";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

export const changeName = z
  .string()
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const workspace = z.object({
  checkout: z.string(),
  planningRoot: z.string(),
  changeDir: z.string(),
  store: z.string().optional(),
});
export type Workspace = z.infer<typeof workspace>;

const claimKeys = workspace.pick({ checkout: true, planningRoot: true, changeDir: true }).partial();
export type ClaimKeys = z.infer<typeof claimKeys>;

export function sameWorkspace(a: Workspace, b: Workspace) {
  return (
    a.checkout === b.checkout &&
    a.planningRoot === b.planningRoot &&
    a.changeDir === b.changeDir &&
    a.store === b.store
  );
}

export const preflightInput = z.object({
  cwd: z.string(),
  change: changeName.optional(),
  store: z.string().optional(),
  checkout: z.string().optional(),
  provider: z.string().optional(),
  available: z.array(z.string()).optional(),
});
export type PreflightInput = z.infer<typeof preflightInput>;
export const maxProcessProbe = 30;

export const evidence = z.object({
  version: z.number().int().positive(),
  implementation: z.string(),
  plan: z.string(),
  artifacts: z.string(),
  meaning: z.string(),
  mainSpecs: z.string(),
  mainSpecsIndex: z.string().nullable(),
  index: z.string(),
  changeIndex: z.string().nullable(),
  archiveIndex: z.string().optional(),
  full: z.string(),
  completedTasks: z.array(z.string()).optional(),
  gitStatus: z.array(z.object({ root: z.string(), status: z.string() })),
});
export type Evidence = z.infer<typeof evidence>;

export const processIdentity = z.object({ started: z.string().optional(), boot: z.string().optional() });
export type ProcessIdentity = z.infer<typeof processIdentity>;
export const checkSpec = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  command: z.string().refine(value => value.trim() !== "", "command must not be blank"),
  timeoutMs: z.number().int().positive(),
});
export type CheckSpec = z.infer<typeof checkSpec>;
// The Loop-owned declaration of a checkout's final checks.
export const declaration = z.object({ checks: z.array(checkSpec).min(1) }).refine(
  value => new Set(value.checks.map(check => check.id)).size === value.checks.length, "check IDs must be unique");
export const declarationShape = '{ "checks": [{ "id": "unit", "command": "npm test", "timeoutMs": 600000 }] }';
export const declarationFile = "openspec-loop.json";
export const checkRun = z.object({
  id: z.string(),
  command: z.string(),
  exitCode: z.number().nullable(),
  signal: z.string().optional(),
  timedOut: z.boolean(),
  durationMs: z.number(),
  outputTail: z.string(),
  before: z.string(),
  after: z.string(),
});
export type CheckRun = z.infer<typeof checkRun>;
export const archiveRun = checkRun.omit({ outputTail: true });
export type ArchiveRun = z.infer<typeof archiveRun>;
// A run passes only when it exited zero in time and the checkout was the requested candidate before and after it.
export const passed = (run: Pick<CheckRun, "exitCode" | "timedOut" | "before" | "after">, full: string) =>
  run.exitCode === 0 && !run.timedOut && run.before === full && run.after === full;
// The declared IDs that have no passing run on this fingerprint.
export const missingRuns = (declared: string[], runs: Pick<CheckRun, "id" | "exitCode" | "timedOut" | "before" | "after">[], full: string) =>
  declared.filter(id => !runs.some(run => run.id === id && passed(run, full)));
const handoff = z.object({ identity: z.string(), plan: z.string(), mainSpecs: z.string(), checks: z.array(checkSpec) });
export type Handoff = z.infer<typeof handoff>;
const inventory = z.array(z.object({ path: z.string(), content: z.string(), mode: z.number() }));
const args = z.object({ workspace, change: changeName });
const intent = args.extend({
  id: z.string(),
  destination: z.string(),
  timeZone: z.string(),
  checks: z.array(z.string()),
  declared: z.array(z.string()),
  checkRuns: z.array(archiveRun),
  verified: evidence,
  baseline: inventory,
  expected: inventory,
  invocation: z.array(z.string()),
  lastAction: z.string(),
});
const outcome = z.object({
  kind: z.enum(["inspection", "success"]),
  change: changeName,
  intentId: z.string(),
  checks: z.array(z.string()),
  checkRuns: z.array(archiveRun),
  active: z.string(),
  archive: z.string(),
  specRoot: z.string(),
  differences: z.array(z.string()),
  lastAction: z.string(),
  gitStatus: evidence.shape.gitStatus,
  observation: z.string(),
});
export const hostContract = defineRpcContract({
  preflight: { input: preflightInput, output: workspace },
  intake: {
    input: preflightInput.extend({ identify: z.boolean() }),
    output: z.union([
      z.object({ workspace, change: changeName.optional(), handoff: handoff.optional() }),
      z.object({ error: z.string(), keys: claimKeys }),
    ]),
  },
  planning: {
    input: preflightInput.extend({ existingPlan: z.boolean() }),
    output: z.union([
      z.object({ workspace, identity: z.string().nullable() }),
      z.object({ error: z.string(), keys: claimKeys }),
    ]),
  },
  nativeSkill: {
    input: z.object({ checkout: z.string(), provider: z.string(), name: z.string() }),
    output: z.object({ name: z.string(), path: z.string(), digest: z.string() }).nullable(),
  },
  openspec: { input: z.object({}), output: z.object({ path: z.string() }) },
  snapshot: { input: workspace, output: evidence },
  identity: { input: workspace, output: z.string().nullable() },
  review: {
    input: args.extend({ unstarted: z.boolean() }),
    output: z.array(z.object({ location: z.string(), evidence: z.string(), expected: z.string() })),
  },
  prepare: {
    input: args.extend({
      id: z.string(),
      checks: z.array(z.string()),
      declared: z.array(z.string()),
      checkRuns: z.array(checkRun),
      verified: evidence,
    }),
    output: intent,
  },
  gate: { input: intent, output: z.boolean() },
  observe: {
    input: z.object({
      intent: intent
        .partial({ checks: true, baseline: true, expected: true })
        .extend({ verified: z.unknown().optional() }),
    }),
    output: outcome,
  },
  runChecks: {
    input: z.object({
      workspace,
      handoff: z.string(),
      attempt: z.string(),
      fingerprint: z.string(),
      checks: z.array(checkSpec),
    }),
    output: z.discriminatedUnion("state", [
      z.object({ state: z.literal("running"), runs: z.array(checkRun), current: z.string().nullable() }),
      z.object({ state: z.literal("finished"), runs: z.array(checkRun) }),
      z.object({ state: z.literal("mismatch"), observed: z.string() }),
      z.object({ state: z.literal("error"), error: z.string() }),
    ]),
  },
  stopChecks: { input: z.object({ handoff: z.string() }), output: z.literal(true) },
  writable: {
    input: z.object({ workspace, roots: z.array(z.string()), unrestricted: z.boolean() }),
    output: z.literal(true),
  },
  // A bare ID asks only whether it is alive. An object also names the identity recorded for it.
  processes: {
    input: z.array(z.union([z.number().int().min(2), processIdentity.extend({ pid: z.number().int().min(2) })])),
    output: z.array(z.number()),
  },
  processIdentity: { input: z.number().int().min(2), output: processIdentity },
  detached: {
    input: z.object({ roots: z.array(z.string()), since: z.number() }),
    output: z.array(z.object({ pid: z.number(), command: z.string(), path: z.string() })),
  },
});

// A refreshed dated assessment may differ from the saved one only in its destination and ID.
export function sameAssessment<T extends { id: string; destination: string }>(saved: T, refreshed: T) {
  return isDeepStrictEqual({ ...saved, id: "", destination: "" }, { ...refreshed, id: "", destination: "" });
}
