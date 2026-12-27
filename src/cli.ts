import { parseArgs } from "node:util";
import { z } from "zod";
import type { PluginCliContext, PluginCliResult } from "@get-bb/plugin-sdk";
import { changeName } from "./host-contract.ts";
import { phaseInput, type loop } from "./loop.ts";

const usages = {
  prepare: "<change> --brief <agreed-brief-text> [--existing-plan] [--store <id>] [--checkout <path>]",
  release: "<preparation-id>",
  start: "[<change>] [--store <id>] [--checkout <path>]",
  status: "[<handoff-or-run>]",
  close: "<handoff-or-run> [--abandon-unbound <attempt>]",
  stop: "<handoff-or-run>",
  resume: "<handoff-or-run> [--verify-only]",
  advance: "<completed-run-id>",
  answer: "<handoff> <attempt> <decision> (--answer <text> | --adopt <fingerprint> [--answer <explanation>])",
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
          json: { type: "boolean" },
          brief: { type: "string" },
          "existing-plan": { type: "boolean" },
          store: { type: "string" },
          checkout: { type: "string" },
          answer: { type: "string" },
          adopt: { type: "string" },
          observation: { type: "string" },
          "abandon-unbound": { type: "string" },
          "verify-only": { type: "boolean" },
        },
      });
      const [id, attempt, decision] = positionals;
      if (command !== "prepare" && (v.brief !== undefined || v["existing-plan"] !== undefined)) throw new Error(help);
      if (command !== "close" && v["abandon-unbound"] !== undefined) throw new Error(help);
      if (command !== "resume" && v["verify-only"] !== undefined) throw new Error(help);
      if (command !== "answer" && v.adopt !== undefined) throw new Error(help);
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
          result = await api.resume(owner, id, v["verify-only"]);
          break;
        case "advance":
          if (positionals.length !== 1) throw new Error(help);
          result = await api.advance(owner, id);
          break;
        case "answer":
          if (positionals.length !== 3 || !(v.adopt?.trim() || v.answer?.trim())) throw new Error(help);
          result = v.adopt === undefined ? api.answer(owner, id, attempt, decision, v.answer!)
            : await api.adopt(owner, id, attempt, decision, v.adopt, v.answer);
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
