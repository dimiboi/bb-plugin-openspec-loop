import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { checkArchiveActive, confirmArchive, prepareArchiveSetup, readArchiveBinding, readArchiveSource, retireArchivePermit } from "./src/archive-host.ts";
import { checkArchiveV3, readOriginalVerifyTree } from "./src/archive-v3.ts";
import { hostContract } from "./src/host-contract.ts";
import { admitPlan, checkArchiveCalendar, checkReviewSync, checkSync, checkSyncBaseline, cleanSyncStages, findArchive, prepareSync } from "./src/host-closeout.ts";
import { implementationScope, planStatus, planningArtifacts, snapshot } from "./src/host-evidence.ts";
import { cleanWorkerPayload, stageWorkerPayload } from "./src/host-payload.ts";
import { confirmWritable, directoryIdentity, nativeSkillOrigin, resolveWorkspace, systemCommandProcessor } from "./src/host-workspace.ts";

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    systemCommandProcessor: (_, { signal }) => systemCommandProcessor(signal),
    preflight: (input, { signal, lifecycle }) => resolveWorkspace(input, AbortSignal.any([signal, lifecycle.signal])),
    nativeSkillOrigin: ({ checkout, provider, name }) => nativeSkillOrigin(checkout, provider, name),
    snapshot: ({ workspace, archivePath, authorScope, archiveEvidenceVersion }, { signal }) =>
      snapshot(workspace, archivePath, signal, authorScope, archiveEvidenceVersion),
    planningArtifacts: ({ workspace, archivePath }, { signal }) => planningArtifacts(workspace, archivePath, signal),
    implementationScope: (workspace, { signal }) => implementationScope(workspace, signal),
    planStatus: ({ workspace, change, complete }, { signal }) => planStatus(workspace, change, complete, signal),
    admitPlan: (input, { signal, lifecycle }) => admitPlan(input, AbortSignal.any([signal, lifecycle.signal])),
    proposal: directoryIdentity,
    checkReviewSync: ({ workspace, change, reviewed, unstarted }, { signal }) => checkReviewSync(workspace, change, reviewed, signal, undefined, unstarted),
    prepareSync: ({ workspace, change, verified }, { signal }) => prepareSync(workspace, change, verified, signal),
    checkSync: ({ workspace, change, inventory, updates, validate, observed, pinnedValidation }, { signal }) =>
      checkSync(workspace, change, inventory, updates, validate, signal, observed, pinnedValidation),
    checkSyncBaseline: ({ workspace, inventory, updates, baselineDigest }) => checkSyncBaseline(workspace, inventory, updates, baselineDigest),
    cleanSyncStages: ({ workspace, stages, updates }) => cleanSyncStages(workspace, stages, updates),
    destination: ({ workspace, change, zone }) => checkArchiveCalendar(workspace, change, zone),
    stageWorkerPayload: ({ workspace, id, program }, { experimental_paths }) => stageWorkerPayload(experimental_paths.dataDir, workspace, id, program),
    cleanWorkerPayloads: ({ workspace, ids }, { experimental_paths }) => {
      for (const id of ids) cleanWorkerPayload(experimental_paths.dataDir, workspace, id);
      return true as const;
    },
    archiveSetup: ({ workspace, grantId }) => prepareArchiveSetup(workspace, grantId),
    archiveBinding: ({ workspace, setup }) => readArchiveBinding(workspace, setup),
    archiveSource: ({ workspace, change }) => readArchiveSource(workspace, change),
    checkArchiveActive: ({ workspace, change, artifacts, source }) => checkArchiveActive(workspace, change, artifacts, source),
    checkArchiveV3: ({ workspace, archivePath, brief, plan, verified, synced, verifyTree, validate }, { signal }) =>
      checkArchiveV3(workspace, archivePath, brief, plan, verified, synced, verifyTree, validate, signal),
    verifyArchiveTree: async ({ workspace, blob, digest }, { signal }) => {
      await readOriginalVerifyTree(workspace, blob, digest, signal);
      return true as const;
    },
    confirmArchive: ({ workspace, change, artifacts, path, source, window }) => confirmArchive(workspace, change, artifacts, path, source, window),
    retireArchive: ({ workspace, setup, binding }) => retireArchivePermit(workspace, setup, binding),
    findArchive: ({ workspace, change, since, artifacts, destination, peer }, { signal }) => findArchive(workspace, change, since, artifacts, destination, signal, peer),
    liveProcesses: (pids) => pids.filter((pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
        throw error;
      }
    }),
    writable: ({ workspace, roots, unrestricted }) => confirmWritable(workspace, roots, unrestricted),
  },
});
