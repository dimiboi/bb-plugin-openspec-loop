import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { executionView } from "./execution-record.ts";
import type { phaseExecution } from "./phase-execution.ts";
import { loopUiRpcContract, type LoopRunView } from "./ui-contract.ts";

type ExecutionView = ReturnType<typeof executionView>;

function publicDiagnostic(run: ExecutionView): string | null {
  // SDK and provider errors can contain private inputs. The parent CLI has the exact diagnostics.
  switch (run.state) {
    case "held": return "A BB worker attachment could not be verified. The attempt stays held.";
    case "rejected": return "The launch was rejected before BB created a worker.";
    case "failed":
      return run.completion?.providerCause
        ? "BB recorded a provider failure for this worker. The owning parent can inspect the cause in Loop status."
        : "BB recorded a failure for this execution. The owning parent can inspect Loop status.";
    case "reserved":
      return run.diagnostic ? "A launch check blocked dispatch. The owning parent can inspect Loop status." : null;
    default: return null;
  }
}

function runView(run: ExecutionView): LoopRunView {
  const { runId, change, phase, state, active, canStop, reservedAt, selection } = run;
  const { provider, model, reasoningLevel } = selection;
  return {
    runId, change, phase, state, active, canStop, reservedAt,
    workerId: run.workerId ?? null,
    startedAt: run.attachedAt ?? null,
    finishedAt: run.completion?.at ?? null,
    selection: { provider, model, reasoningLevel },
    diagnostic: publicDiagnostic(run),
    cancellation: run.cancellation?.state ?? null,
    resultAvailable: !!run.acceptance,
  };
}

export function registerExecutionUi(rpc: Pick<BbPluginApi["rpc"], "register">,
    execution: Pick<ReturnType<typeof phaseExecution>, "active" | "details" | "cancelExternal">) {
  // Client IDs select a record. The only write here is exact, external worker cancellation.
  rpc.register(loopUiRpcContract, {
    loopActiveRuns: ({ ownerThreadId }) => ({ runs: execution.active(ownerThreadId).map(runView) }),
    loopRunView: input => {
      const run = execution.details(input);
      return { run: run && runView(run) };
    },
    loopStopRun: async input => ({ cancellationRecorded: await execution.cancelExternal(input) }),
  });
}
