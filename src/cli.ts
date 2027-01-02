import { parseArgs } from "node:util";
import { z } from "zod";
import type { PluginCliContext, PluginCliResult } from "@get-bb/plugin-sdk";
import { changeName } from "./host-contract.ts";
import { phaseInput, type loop } from "./loop.ts";

const usages = {
  prepare: "<change> --brief <agreed-brief-text> [--existing-plan] [--store <id>] [--checkout <path>]",
  release: "<preparation-id>",
  start: "[<change>] [--store <id>] [--checkout <path>] [--continue-phases]",
  status: "[<handoff-or-run>]",
  close: "<handoff-or-run> [--abandon-unbound <attempt>]",
  stop: "<handoff-or-run>",
  resume: "<handoff-or-run> [--verify-only | --attempt <attempt> --decision <id> [--decision <id> ...] --operation continue|revise [--after-stop]]",
  advance: "<completed-run-id>",
  question: "<run> <attempt> (--kind routine|scope --question <text> --evidence <text> --consequence <text> [--plan-revision] | --elevate <decision>)",
  answer: "<handoff> <attempt> <decision> (--source parent|human --answer <text> [--interpretation <text>] [--opening <id>] [--clarification <question>] | --receipt <id> --interpretation <text> | --adopt <fingerprint> [--answer <explanation>])",
  resolve: "<handoff> <intent> --observation <digest>",
  phase: "<operation-json>",
};
export const registration = {
  name: "openspec-loop",
  summary: "Run an agreed OpenSpec change through independent checks and native archive",
  commands: Object.entries(usages).map(([name, args]) => ({
    name,
    summary: name + " an OpenSpec Loop handoff",
    usage: ("bb openspec-loop " + name + " " + args).trim() + " [--json]",
  })),
};
const help = registration.commands.map((cmd) => cmd.usage).join("\n");
export function loopCommand(api: ReturnType<typeof loop>) {
  return async (argv: string[], ctx: PluginCliContext): Promise<PluginCliResult> => {
    if (!argv.length || argv.includes("--help")) return { exitCode: 0, stdout: help };
    try {
      const owner = ctx.threadId;
      if (!owner) throw new Error("Run this command in a BB project thread.");
      const [command, ...args] = argv;
      const { positionals, values: v, tokens } = parseArgs({
        args,
        allowPositionals: true,
        tokens: true,
        options: {
          "continue-phases": { type: "boolean" },
          json: { type: "boolean" },
          brief: { type: "string" },
          "existing-plan": { type: "boolean" },
          store: { type: "string" },
          checkout: { type: "string" },
          answer: { type: "string" },
          source: { type: "string" },
          receipt: { type: "string" },
          opening: { type: "string" },
          clarification: { type: "string" },
          interpretation: { type: "string" },
          elevate: { type: "string" },
          kind: { type: "string" },
          question: { type: "string" },
          evidence: { type: "string" },
          consequence: { type: "string" },
          "plan-revision": { type: "boolean" },
          attempt: { type: "string" },
          decision: { type: "string", multiple: true },
          operation: { type: "string" },
          "after-stop": { type: "boolean" },
          adopt: { type: "string" },
          observation: { type: "string" },
          "abandon-unbound": { type: "string" },
          "verify-only": { type: "boolean" },
        },
      });
      const [id, attempt, decision] = positionals;
      const allowed: Record<string, string[]> = {
        prepare: ["brief", "existing-plan", "store", "checkout"],
        start: ["store", "checkout", "continue-phases"], close: ["abandon-unbound"], resolve: ["observation"],
        question: v.elevate !== undefined ? ["elevate"] : ["kind", "question", "evidence", "consequence", "plan-revision"],
        answer: v.adopt !== undefined ? ["adopt", "answer"] : v.receipt !== undefined
          ? ["receipt", "interpretation"] : ["source", "answer", "interpretation", "opening", "clarification"],
        resume: v["verify-only"] ? ["verify-only"] : ["attempt", "decision", "operation", "after-stop"],
      };
      const seen = new Set<string>();
      for (const token of tokens) {
        if (token.kind !== "option" || token.name === "json") continue;
        if (!allowed[command]?.includes(token.name) || token.name !== "decision" && seen.has(token.name))
          throw new Error(help);
        seen.add(token.name);
      }
      let result;
      switch (command) {
        case "prepare":
          if (positionals.length !== 1 || !v.brief?.trim()) throw new Error(help);
          result = await api.prepare(owner, { change: changeName.parse(id), store: v.store, checkout: v.checkout },
            v.brief, v["existing-plan"]);
          break;
        case "release":
          if (positionals.length !== 1) throw new Error(help);
          result = api.release(owner, id);
          break;
        case "start":
          if (positionals.length > 1) throw new Error(help);
          result = await api.start(owner, {
            ...(v["continue-phases"] && { continuePhases: true }),
            ...(id !== undefined && { change: changeName.parse(id) }),
            store: v.store,
            checkout: v.checkout,
          });
          break;
        case "status":
          if (positionals.length > 1) throw new Error(help);
          result = api.preparationStatus(owner, id) ?? await api.status(owner, id, id !== undefined);
          break;
        case "close":
          if (positionals.length !== 1) throw new Error(help);
          result = await api.close(owner, id, v["abandon-unbound"]);
          break;
        case "stop":
          if (positionals.length !== 1) throw new Error(help);
          result = await api.stop(owner, id);
          break;
        case "resume":
          if (positionals.length !== 1) throw new Error(help);
          if (seen.size && !v["verify-only"]) {
            if (!v.attempt || !v.decision?.length || !["continue", "revise"].includes(v.operation ?? ""))
              throw new Error(help);
            result = await api.resume(owner, id, false, { attempt: v.attempt, decisions: v.decision,
              operation: z.enum(["continue", "revise"]).parse(v.operation), afterStop: v["after-stop"] });
          } else result = await api.resume(owner, id, v["verify-only"]);
          break;
        case "advance":
          if (positionals.length !== 1) throw new Error(help);
          result = await api.advance(owner, id);
          break;
        case "question":
          if (positionals.length !== 2) throw new Error(help);
          result = api.question(owner, id, attempt, v.elevate !== undefined ? { elevate: v.elevate } : {
            kind: z.enum(["routine", "scope"]).parse(v.kind), planRevision: !!v["plan-revision"],
            question: v.question!, evidence: v.evidence!, consequence: v.consequence!,
          });
          break;
        case "answer":
          if (positionals.length !== 3 || !(v.adopt?.trim() || v.answer?.trim() || v.receipt?.trim() && v.interpretation?.trim()))
            throw new Error(help);
          result = v.adopt !== undefined ? await api.adopt(owner, id, attempt, decision, v.adopt, v.answer)
            : await api.answer(owner, id, attempt, decision, v.answer, v.receipt ? "human" : z.enum(["parent", "human"]).parse(v.source),
              { receipt: v.receipt, interpretation: v.interpretation, opening: v.opening, clarification: v.clarification, projectId: ctx.projectId });
          break;
        case "resolve":
          if (positionals.length !== 2 || !v.observation) throw new Error(help);
          result = await api.resolve(owner, id, attempt, v.observation);
          break;
        case "phase":
          if (positionals.length !== 1) throw new Error(help);
          result = await api.phase(owner, phaseInput.parse(JSON.parse(id)));
          break;
        default:
          throw new Error(help);
      }
      return { exitCode: 0, stdout: JSON.stringify(result, null, v.json ? undefined : 2) };
    } catch (error) {
      const message = error instanceof z.ZodError ? error.message : String(error);
      return {
        exitCode: 1,
        stderr: message,
        ...(argv.includes("--json") && { stdout: JSON.stringify({ error: message }) }),
      };
    }
  };
}
