import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { basename } from "node:path";
import { detached, processIdentity, running } from "./src/host-detached.ts";
import { hostContract, type ClaimKeys } from "./src/host-contract.ts";
import { runChecks, stopChecks } from "./src/host-checks.ts";
import { snapshot } from "./src/host-evidence.ts";
import { admitPlan, checkGate, prepareIntent, reconcile, reviewPlan } from "./src/native-closeout.ts";
import { confirmWritable, directoryIdentity, nativeSkill, resolveOpenSpec, resolvePlanningWorkspace, resolveWorkspace } from "./src/host-workspace.ts";

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    preflight: (input, { signal }) => resolveWorkspace(input, signal),
    intake: async (input, { signal }) => {
      let keys: ClaimKeys = {};
      const onKeys = (resolved: ClaimKeys) => { keys = resolved; };
      try {
        const result = input.identify
          ? { workspace: await resolveWorkspace(input, signal, undefined, onKeys, true) }
          : await admitPlan(input, signal, undefined, onKeys);
        return { ...result, change: basename(result.workspace.changeDir) };
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error), keys };
      }
    },
    planning: async (input, { signal }) => {
      let keys: ClaimKeys = {};
      try {
        return await resolvePlanningWorkspace(input, signal, undefined, resolved => { keys = resolved; });
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error), keys };
      }
    },
    openspec: async () => ({ path: (await resolveOpenSpec()).path }),
    snapshot: (workspace, { signal }) => snapshot(workspace, undefined, signal),
    nativeSkill: ({ checkout, provider, name }) => nativeSkill(checkout, provider, name),
    identity: directoryIdentity,
    review: ({ workspace, change, unstarted }) => reviewPlan(workspace, change, unstarted),
    prepare: ({ workspace, change, id, checks, declared, checkRuns, verified }) =>
      prepareIntent(workspace, change, id, checks, declared, checkRuns, verified),
    runChecks: (input) => runChecks(input),
    stopChecks: ({ handoff }) => stopChecks(handoff),
    gate: (intent) => checkGate(intent),
    observe: ({ intent }) => reconcile(intent),
    writable: ({ workspace, roots, unrestricted }) => confirmWritable(workspace, roots, unrestricted),
    detached: ({ roots, since }) => detached(roots, since),
    processes: async (probes) => {
      const live: number[] = [];
      for (const probe of probes) {
        const { pid, ...expected } = typeof probe === "number" ? { pid: probe } : probe;
        if (await running(pid, expected)) live.push(pid);
      }
      return live;
    },
    processIdentity: (pid) => processIdentity(pid),
  },
});
