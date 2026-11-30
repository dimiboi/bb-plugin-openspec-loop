import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { hostContract } from "./src/host-contract.ts";
import { snapshot } from "./src/host-evidence.ts";
import { admitPlan, checkGate, prepareIntent, reconcile, reviewPlan } from "./src/native-closeout.ts";
import { confirmWritable, directoryIdentity, nativeSkill, resolveWorkspace } from "./src/host-workspace.ts";

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    preflight: (input, { signal }) => resolveWorkspace(input, signal),
    admit: (input, { signal }) => admitPlan(input, signal),
    snapshot: (workspace, { signal }) => snapshot(workspace, undefined, signal),
    nativeSkill: ({ checkout, provider, name }) => nativeSkill(checkout, provider, name),
    identity: directoryIdentity,
    review: ({ workspace, change, unstarted }) => reviewPlan(workspace, change, unstarted),
    prepare: ({ workspace, change, id, checks, verified }) =>
      prepareIntent(workspace, change, id, checks, verified),
    gate: (intent) => checkGate(intent),
    observe: ({ intent, settled }) => reconcile(intent, settled),
    writable: ({ workspace, roots, unrestricted }) => confirmWritable(workspace, roots, unrestricted),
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
