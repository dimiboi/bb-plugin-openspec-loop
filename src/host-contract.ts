import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const changeName = z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const workspace = z.object({
  workerTransport: z.literal("staged").optional(),
  // Persisted by earlier Windows hosts.
  workerShell: z.literal("powershell").optional(),
  checkout: z.string(),
  planningRoot: z.string(),
  changeDir: z.string(),
  store: z.string().optional(),
});
export type Workspace = z.infer<typeof workspace>;

export function sameWorkspace(a: Workspace, b: Workspace) {
  return a.checkout === b.checkout && a.planningRoot === b.planningRoot && a.changeDir === b.changeDir && a.store === b.store;
}

export const preflightInput = z.object({
  cwd: z.string(),
  change: changeName,
  store: z.string().optional(),
  checkout: z.string().optional(),
  provider: z.string().optional(),
  available: z.array(z.string()).optional(),
  fromExistingPlan: z.boolean().optional(),
  allowExisting: z.boolean().optional(),
});
export type PreflightInput = z.infer<typeof preflightInput>;
export const maxProcessProbe = 30;

const scopeReceipt = z.tuple([z.string(), z.string(), z.string().optional()]);
export type ScopeReceipt = z.infer<typeof scopeReceipt>;
const localWrite = z.object({ order: z.number().int().positive(), before: z.string().optional(), after: z.string().optional() });
export type LocalWrite = z.infer<typeof localWrite>;

const authorScope = z.object({
  paths: z.array(z.tuple([z.string(), z.string()])),
  indexPaths: z.array(z.tuple([z.string(), z.string()])).optional(),
  excluded: z.array(z.string()),
  released: z.array(scopeReceipt).optional(),
  localWrites: z.array(localWrite).optional(),
  since: z.number().optional(),
  mainSpecsReceipt: z.number().int().nonnegative().optional(),
});
export type AuthorScope = z.infer<typeof authorScope>;

const evidence = z.object({
  version: z.number().int().positive().optional(),
  implementation: z.string(), plan: z.string(), artifacts: z.string(), meaning: z.string(),
  mainSpecs: z.string(), mainSpecsIndex: z.string().nullable().optional(), legacyMainSpecsIndex: z.string().optional(),
  index: z.string().optional(), changeIndex: z.string().nullable().optional(), archiveIndex: z.string().optional(), full: z.string(),
  gitStatus: z.array(z.object({ root: z.string(), status: z.string() })),
  authorScope: authorScope.optional(),
  mainSpecsReceipt: z.number().int().nonnegative().optional(),
});
export type Evidence = z.infer<typeof evidence>;

const fileMode = z.number().int().min(0).max(0o7777);
const update = z.object({
  path: z.string(), delta: z.string(), baseline: z.string().nullable(), expected: z.string().nullable(),
  baselineMode: fileMode.optional(), creationMode: fileMode.optional(),
});
const syncPlan = z.object({
  destination: z.string(), planDigest: z.string(), baselineDigest: z.string(), inventory: z.string(), updates: z.array(update), omitted: z.boolean(),
  zone: z.string().optional(), specRulesChecked: z.literal(true),
});
export type SyncPlan = z.infer<typeof syncPlan>;
const syncStage = z.object({ path: z.string(), token: z.string().uuid() });
export type SyncStage = z.infer<typeof syncStage>;
const archiveSetup = z.object({ scratch: z.string(), grantId: z.uuid() });
export type ArchiveSetup = z.infer<typeof archiveSetup>;
const archiveBinding = z.object({ directory: z.string(), permit: z.string(), value: z.uuid() });
export type ArchiveBinding = z.infer<typeof archiveBinding>;
const archiveSource = z.object({ identity: z.string().nullable(), occupied: z.array(z.string()) });
export type ArchiveSource = z.infer<typeof archiveSource>;
const archiveGap = z.object({
  kind: z.enum(["legacy-command", "spec-ownership", "spec-index", "verify-mode"]),
  path: z.string(), checkpoint: z.string(), detail: z.string(), source: z.enum(["bb-event", "git-blob"]).optional(),
});
export type ArchiveGap = z.infer<typeof archiveGap>;

const approvedTask = z.object({ line: z.number(), description: z.string() });
const handoff = z.object({ identity: z.string(), plan: z.string(), mainSpecs: z.string() });
export type Handoff = z.infer<typeof handoff>;

export const hostContract = defineRpcContract({
  systemCommandProcessor: { input: z.null(), output: z.string().nullable(), experimental_retryable: true },
  preflight: { input: preflightInput, output: workspace, experimental_retryable: true },
  nativeSkillOrigin: {
    input: z.object({ checkout: z.string(), provider: z.string(), name: z.string() }),
    output: z.enum(["project", "user"]).nullable(), experimental_retryable: true,
  },
  admitPlan: { input: preflightInput, output: z.object({ workspace, handoff }), experimental_retryable: true },
  snapshot: {
    input: z.object({ workspace, archivePath: z.string().optional(), authorScope: z.array(z.string()).optional(),
      archiveEvidenceVersion: z.union([z.literal(3), z.literal(5), z.literal(6)]).optional() }),
    output: evidence, experimental_retryable: true,
  },
  planningArtifacts: {
    input: z.object({ workspace, archivePath: z.string().optional() }), output: z.array(scopeReceipt), experimental_retryable: true,
  },
  implementationScope: { input: workspace, output: z.string(), experimental_retryable: true },
  planStatus: {
    input: z.object({ workspace, change: changeName, complete: z.boolean() }),
    output: z.object({
      total: z.number(), remaining: z.number(), specs: z.array(z.string()), omitted: z.boolean(),
      tasks: z.array(z.object({ line: z.number(), description: z.string(), done: z.boolean() })),
    }),
    experimental_retryable: true,
  },
  proposal: {
    input: workspace, output: z.string().nullable(), experimental_retryable: true,
  },
  checkReviewSync: {
    input: z.object({ workspace, change: changeName, unstarted: z.boolean().optional(), reviewed: evidence.pick({ plan: true, mainSpecs: true }) }),
    output: z.union([z.boolean(), z.array(approvedTask)]), experimental_retryable: true,
  },
  prepareSync: {
    input: z.object({ workspace, change: changeName, verified: evidence.pick({ plan: true, mainSpecs: true }) }),
    output: syncPlan.nullable(), experimental_retryable: true,
  },
  checkSync: {
    input: z.object({ workspace, change: changeName, inventory: z.string(), updates: z.array(update), validate: z.boolean(),
      observed: z.object({ mainSpecs: z.string(), stages: z.array(syncStage) }).optional(), pinnedValidation: z.boolean().optional() }),
    output: z.array(z.string()), experimental_retryable: true,
  },
  checkSyncBaseline: {
    input: z.object({ workspace, inventory: z.string(), updates: z.array(update), baselineDigest: z.string() }),
    output: z.array(z.string()), experimental_retryable: true,
  },
  cleanSyncStages: {
    input: z.object({ workspace, stages: z.array(syncStage), updates: z.array(update) }),
    output: z.literal(true), experimental_retryable: true,
  },
  destination: {
    input: z.object({ workspace, change: changeName, zone: z.string().optional() }),
    output: z.object({ destination: z.string(), zone: z.string() }), experimental_retryable: true,
  },
  stageWorkerPayload: {
    input: z.object({ workspace, id: z.uuid(), program: z.string() }), output: z.string(),
  },
  cleanWorkerPayloads: {
    input: z.object({ workspace, ids: z.array(z.uuid()) }), output: z.literal(true),
  },
  archiveSetup: {
    input: z.object({ workspace, grantId: z.uuid() }), output: archiveSetup, experimental_retryable: true,
  },
  archiveBinding: {
    input: z.object({ workspace, setup: archiveSetup }), output: archiveBinding, experimental_retryable: true,
  },
  archiveSource: {
    input: z.object({ workspace, change: changeName }), output: archiveSource, experimental_retryable: true,
  },
  checkArchiveActive: {
    input: z.object({ workspace, change: changeName, artifacts: z.string(), source: archiveSource }),
    output: z.literal(true), experimental_retryable: true,
  },
  checkArchiveV3: {
    input: z.object({ workspace, archivePath: z.string(), brief: z.string(), plan: syncPlan, verified: evidence, synced: evidence,
      verifyTree: z.string().optional(), validate: z.boolean() }),
    output: archiveGap.nullable(), experimental_retryable: true,
  },
  verifyArchiveTree: {
    input: z.object({ workspace, blob: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/), digest: z.string() }),
    output: z.literal(true), experimental_retryable: true,
  },
  confirmArchive: {
    input: z.object({ workspace, change: changeName, artifacts: z.string(), path: z.string().optional(),
      source: archiveSource.optional(), window: z.object({ zone: z.string(), start: z.number(), end: z.number() }).optional() }),
    output: z.string().nullable(), experimental_retryable: true,
  },
  retireArchive: {
    input: z.object({ workspace, setup: archiveSetup, binding: archiveBinding }), output: z.enum(["retired", "started"]),
  },
  findArchive: {
    input: z.object({ workspace, change: changeName, since: z.number(), artifacts: z.string(), destination: z.string().optional(), peer: z.boolean().optional() }),
    output: z.string().nullable(), experimental_retryable: true,
  },
  liveProcesses: {
    input: z.array(z.number().int().min(2).max(2_147_483_647)).max(maxProcessProbe),
    output: z.array(z.number()), experimental_retryable: true,
  },
  writable: {
    input: z.object({ workspace, roots: z.array(z.string()).max(100), unrestricted: z.boolean() }),
    output: z.literal(true),
    experimental_retryable: true,
  },
});
