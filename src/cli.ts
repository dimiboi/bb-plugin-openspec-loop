import { parseArgs } from "node:util";
import type { PluginCliContext, PluginCliResult } from "@get-bb/plugin-sdk";

const commands = [
  { name: "start", summary: "Start the owner's agreed change", usage: "bb openspec-loop start <change> --brief <brief> [--from-existing-plan] [--store <id>] [--checkout <path>] [--json]" },
  { name: "status", summary: "Inspect a run owned by this parent thread", usage: "bb openspec-loop status [<run-id>] [--json]" },
  { name: "stop", summary: "Fence and settle the current run", usage: "bb openspec-loop stop <run-id> [--json]" },
  { name: "resume", summary: "Reconcile and resume the current run", usage: "bb openspec-loop resume <run-id> [--json]" },
  { name: "answer", summary: "Answer an exact scope decision", usage: "bb openspec-loop answer <run-id> <attempt-id> <decision-id> --answer <text> [--disposition <proceed|reject>] [--json]" },
  { name: "adopt-proposal", summary: "Confirm the existing proposal directory for this run", usage: "bb openspec-loop adopt-proposal <run-id> <change-dir> [--json]" },
  { name: "settle-process", summary: "Record evidence for a process report without a usable PID", usage: "bb openspec-loop settle-process <run-id> <attempt-id> <report-number> --evidence <text> [--json]" },
  { name: "settle-dispatch", summary: "Confirm settlement of an unacknowledged dispatch", usage: "bb openspec-loop settle-dispatch <run-id> <attempt-id> --evidence <text> [--json]" },
  { name: "redeliver-report", summary: "Redeliver a cancelled or unconfirmed parent report", usage: "bb openspec-loop redeliver-report <run-id> <report-id> --evidence <text> [--json]" },
  { name: "reconcile-report", summary: "Confirm a report against the accepted BB request", usage: "bb openspec-loop reconcile-report <run-id> <report-id> <request-id> [--json]" },
  { name: "settle-sync", summary: "Confirm the missing index baseline of a stopped legacy Sync", usage: "bb openspec-loop settle-sync <run-id> <write-id> --evidence <text> [--json]" },
  { name: "reconcile-archive", summary: "Verify a reference for a pending Archive reconciliation gap", usage: "bb openspec-loop reconcile-archive <run-id> <gap-id> --source <reference> [--json]" },
] as const;

type Command = typeof commands[number]["name"];
export type ArchiveDisposition = "proceed" | "reject";

export interface LoopCli {
  start(parentId: string, request: { change: string; brief: string; fromExistingPlan?: boolean; store?: string; checkout?: string }): Promise<unknown>;
  status(parentId: string, runId?: string): unknown;
  stop(parentId: string, runId: string): unknown;
  resume(parentId: string, runId: string): unknown;
  answer(parentId: string, runId: string, attemptId: string, decisionId: string, answer: string, disposition?: ArchiveDisposition): unknown;
  adoptProposal(parentId: string, runId: string, changeDir: string): Promise<unknown>;
  settleProcess(parentId: string, runId: string, attemptId: string, reportNumber: number, evidence: string): unknown;
  settleDispatch(parentId: string, runId: string, attemptId: string, evidence: string): unknown;
  settleSync(parentId: string, runId: string, writeId: string, evidence: string): Promise<unknown>;
  redeliverReport(parentId: string, runId: string, reportId: string, evidence: string): Promise<unknown>;
  reconcileReport(parentId: string, runId: string, reportId: string, requestId: string): Promise<unknown>;
  reconcileArchive(parentId: string, runId: string, gapId: string, source: string): Promise<unknown>;
}

export const registration = {
  name: "openspec-loop",
  summary: "Run an agreed OpenSpec change through independent checks and archive",
  commands: [...commands],
};

const usage = ["Usage", ...commands.map(({ usage }) => `  ${usage}`)].join("\n");

export function loopCommand(loop: LoopCli) {
  return async (argv: string[], context: PluginCliContext): Promise<PluginCliResult> => {
    if (!argv.length || argv.includes("--help") || argv[0] === "help") {
      return { exitCode: 0, stdout: usage };
    }
    const json = argv.includes("--json");
    try {
      const [command, ...args] = argv;
      if (!commands.some(({ name }) => name === command)) throw new Error(usage);
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          json: { type: "boolean" },
          "from-existing-plan": { type: "boolean" },
          brief: { type: "string" },
          store: { type: "string" },
          checkout: { type: "string" },
          answer: { type: "string" },
          disposition: { type: "string" },
          evidence: { type: "string" },
          source: { type: "string" },
        },
      });
      const parent = context.threadId;
      if (!parent) throw new Error("Run this command from the BB parent thread.");
      const [id] = positionals;
      const existingPlan = values["from-existing-plan"];
      const hasStartOptions = existingPlan || values.brief !== undefined || values.store !== undefined || values.checkout !== undefined;
      if ((hasStartOptions && command !== "start") || ((values.answer !== undefined || values.disposition !== undefined) && command !== "answer") ||
          (values.source !== undefined && command !== "reconcile-archive") ||
          (values.evidence !== undefined && command !== "settle-process" && command !== "settle-dispatch" && command !== "settle-sync" && command !== "redeliver-report")) throw new Error(usage);
      let result: unknown;
      switch (command as Command) {
        case "start": {
          const brief = existingPlan ? values.brief : values.brief?.trim();
          if (positionals.length !== 1 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ||
              id.length > 100 || !brief?.trim() || brief.length > 16_000) {
            throw new Error(commands[0].usage + "\nProvide the agreed scope and acceptance criteria in the brief.");
          }
          result = await loop.start(parent, { change: id, brief, ...(existingPlan && { fromExistingPlan: true }), store: values.store, checkout: values.checkout });
          break;
        }
        case "status":
          if (positionals.length > 1) {
            throw new Error(commands[1].usage);
          }
          result = loop.status(parent, id);
          break;
        case "stop":
        case "resume":
          if (positionals.length !== 1) throw new Error(usage);
          result = command === "stop" ? loop.stop(parent, id) : loop.resume(parent, id);
          break;
        case "answer": {
          const answer = values.answer?.trim();
          const disposition = values.disposition;
          if (positionals.length !== 3 || !answer || answer.length > 8000 ||
              (disposition !== undefined && disposition !== "proceed" && disposition !== "reject")) throw new Error(commands[4].usage);
          result = loop.answer(parent, id, positionals[1], positionals[2], answer, disposition);
          break;
        }
        case "adopt-proposal":
          if (positionals.length !== 2) throw new Error(commands[5].usage);
          result = await loop.adoptProposal(parent, id, positionals[1]);
          break;
        case "settle-process": {
          const evidence = values.evidence?.trim();
          const number = Number(positionals[2]);
          if (positionals.length !== 3 || !/^[1-9]\d*$/.test(positionals[2]) || !Number.isSafeInteger(number) || !evidence || evidence.length > 8000) {
            throw new Error(commands[6].usage);
          }
          result = loop.settleProcess(parent, id, positionals[1], number, evidence);
          break;
        }
        case "settle-dispatch":
        case "redeliver-report": {
          const evidence = values.evidence?.trim();
          if (positionals.length !== 2 || !evidence || evidence.length > 8000) throw new Error(usage);
          result = command === "settle-dispatch"
            ? loop.settleDispatch(parent, id, positionals[1], evidence)
            : await loop.redeliverReport(parent, id, positionals[1], evidence);
          break;
        }
        case "reconcile-report":
          if (positionals.length !== 3 || !positionals[2].trim()) throw new Error(commands[9].usage);
          result = await loop.reconcileReport(parent, id, positionals[1], positionals[2]);
          break;
        case "settle-sync": {
          const evidence = values.evidence?.trim();
          if (positionals.length !== 2 || !positionals[1].trim() || !evidence || evidence.length > 8000) throw new Error(commands[10].usage);
          result = await loop.settleSync(parent, id, positionals[1], evidence);
          break;
        }
        case "reconcile-archive": {
          const source = values.source?.trim();
          if (positionals.length !== 2 || !positionals[1].trim() || !source || source.length > 300) throw new Error(commands[11].usage);
          result = await loop.reconcileArchive(parent, id, positionals[1], source);
          break;
        }
      }
      return { exitCode: 0, stdout: json ? JSON.stringify(result) : formatStatus(result) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return json ? { exitCode: 1, stdout: JSON.stringify({ error: message }) } : { exitCode: 1, stderr: message };
    }
  };
}

function formatStatus(value: unknown): string {
  if (value === null) return "No OpenSpec loop run in this parent thread.";
  return Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== null && item !== undefined)
    .map(([key, item]) => `${key}\t${typeof item === "string" ? item : JSON.stringify(item)}`)
    .join("\n");
}
