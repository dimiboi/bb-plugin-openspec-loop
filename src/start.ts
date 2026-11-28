import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { skillCatalog } from "./phase-skills.ts";
import { hostContract } from "./host-contract.ts";
import type { LoopCli } from "./cli.ts";
import { phaseFindings, type Runs, type StartRequest } from "./runs.ts";

export function startCommands(bb: BbPluginApi, runs: Runs, wake: (id: string) => void): Pick<LoopCli, "start" | "status"> {
  const host = bb.hosts.experimental_client({ contract: hostContract });

  async function resolveTarget(parentId: string, request: StartRequest) {
    const parent = await bb.sdk.threads.get({ threadId: parentId });
    if (parent.originPluginId === bb.pluginId) throw new Error("A loop worker cannot control a parent run.");
    if (!parent.environmentId || parent.deletedAt !== null || parent.archivedAt !== null) {
      throw new Error("The parent thread has no usable workspace environment.");
    }
    const environment = await bb.sdk.environments.get({ environmentId: parent.environmentId });
    if (environment.projectId !== parent.projectId || environment.status !== "ready" ||
        environment.hostLifecycle !== "active" || environment.lifecycle.phase !== "active" || !environment.path) {
      throw new Error("The parent environment is unavailable.");
    }
    const machine = await bb.sdk.hosts.get({ hostId: environment.hostId });
    if (machine.status !== "connected" || machine.lifecycle.phase !== "active") {
      throw new Error(`The workspace host ${machine.name} is unavailable.`);
    }
    const skills = await skillCatalog(bb, parent.projectId, environment.id, parent.providerId);
    const available = skills.map(({ name }) => name);
    const selection = {
      cwd: environment.path, change: request.change, store: request.store, checkout: request.checkout,
      provider: parent.providerId, available,
    };
    const options = { hostId: machine.id };
    const admitted = request.fromExistingPlan
      ? await host.call("admitPlan", selection, options)
      : { workspace: await host.call("preflight", selection, options) };
    return {
      parentId, projectId: parent.projectId, environmentId: environment.id, hostId: machine.id,
      providerId: parent.providerId, ...admitted,
    };
  }

  return {
    async start(parentId, request) {
      runs.assertParent(parentId);
      const previous = runs.existing(parentId, request);
      let run = previous;
      if (!run) {
        try {
          run = runs.start(await resolveTarget(parentId, request), request);
        } catch (error) {
          run = runs.existing(parentId, request);
          if (!run) throw error;
        }
      }
      wake(run.id);
      return run;
    },
    status(parentId, runId) {
      const run = runs.parentRun(parentId, runId);
      if (!run) return null;
      const attempt = runs.getAttempt(run.attemptId);
      return {
        id: run.id, change: run.request.change, state: run.state, phase: run.phase, generation: run.generation,
        brief: run.request.brief, workspace: run.workspace, workers: runs.workers(run.id), blocker: run.blocker,
        syncWrite: runs.syncWrite(run.id) ?? undefined,
        attempt: attempt && { id: attempt.id, state: attempt.state, role: attempt.role, result: attempt.result,
          lateProcesses: attempt.lateProcesses, processEvidence: attempt.processEvidence, dispatchSettlement: attempt.dispatchSettlement },
        archiveClearance: run.phase === "archive" && run.archiveStarted !== undefined ? {
          startedAt: run.archiveStarted, requestId: attempt?.archiveGrant?.requestId ?? attempt?.clearedRequest,
          acceptedSequence: attempt?.archiveGrant?.sequence ?? attempt?.clearedSequence, checkedDestination: run.syncPlan?.destination,
        } : undefined,
        decision: run.decision, resolvedDecisions: run.resolvedDecisions, findings: phaseFindings(run), repairFindings: run.repairFindings, planRounds: run.planRounds?.length ?? 0,
        implementationRounds: run.implementationRounds?.length ?? 0, archive: run.archivePath, archiveGaps: run.archiveGaps,
        reports: run.reports?.map(({ id, state, text, queuedId, acceptedRequestId, sequence, redeliveryEvidence }) =>
          ({ id, state, text, queuedId, acceptedRequestId, sequence, redeliveryEvidence })),
      };
    },
  };
}
