import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { basename } from "node:path";
import { detached } from "./src/host-detached.ts";
import { hostContract, type ClaimKeys } from "./src/host-contract.ts";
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
    prepare: ({ workspace, change, id, checks, verified }) =>
      prepareIntent(workspace, change, id, checks, verified),
    gate: (intent) => checkGate(intent),
    observe: ({ intent }) => reconcile(intent),
    writable: ({ workspace, roots, unrestricted }) => confirmWritable(workspace, roots, unrestricted),
    detached: ({ roots, since }) => detached(roots, since),
    processes: (pids) =>
      pids.filter((pid) => {
        try {
          process.kill(pid, 0);
          return true;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "ESRCH") return false;
          throw e;
        }
      }),
  },
});
