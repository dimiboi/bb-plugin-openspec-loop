import { z } from "zod";

export const stockRun = z.object({
  type: z.literal("run"),
  id: z.string(),
  originThreadId: z.string(),
  projectId: z.string(),
  environmentId: z.string(),
  sourceHash: z.string(),
  replaySafetyVersion: z.number().nullable().optional(),
  result: z.unknown().optional(),
  error: z.string().nullable().optional(),
  finishedAt: z.number().nullable().optional(),
  args: z.unknown(),
  resumedFromRunId: z.string().nullable(),
  status: z.string(),
  phase: z.string().nullable(),
});
const stockCall = z.object({
  type: z.literal("call"),
  id: z.string(),
  status: z.string(),
  phase: z.string().nullable(),
  source: z.string(),
  childThreadId: z.string().min(1).nullable(),
  runId: z.string().optional(),
  callIndex: z.number().int().nonnegative().optional(),
  cacheKey: z.string().nullable().optional(),
  providerRetryAttempts: z.number().int().nonnegative().optional(),
  repairAttempts: z.unknown().optional(),
  startedAt: z.number().nullable().optional(),
  lastActivityAt: z.number().nullable().optional(),
  finishedAt: z.number().nullable().optional(),
  replaySource: z.string().nullable().optional(),
  resolvedProvider: z.string().optional(),
  resolvedModel: z.string().optional(),
  resolvedReasoningLevel: z.string().optional(),
  replayedFromCallId: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
  result: z.unknown(),
});
// Workflows reports a deleted or expired run with this exact envelope (checked on BB 0.52.0).
// Any other failure, including a reworded message, is an ordinary error and never marks a run unknown.
export class UnknownRun extends Error {
  run: string;
  constructor(run: string, message: string) {
    super(message);
    this.name = "UnknownRun";
    this.run = run;
  }
}
export function isUnknownRun(error: unknown): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 8; e = e.cause, depth++)
    if (e instanceof UnknownRun) return true;
  return false;
}
export type History = { run: z.infer<typeof stockRun>; calls: z.infer<typeof stockCall>[] };
export function stockCli(serverUrl: string, projectId: string, threadId: string) {
  async function post(argv: string[], signal?: AbortSignal) {
    const response = await fetch(new URL("/api/v1/plugins/workflows/cli", serverUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      redirect: "error",
      body: JSON.stringify({ projectId, threadId, argv }),
      signal,
    });
    if (!response.ok) throw new Error("Stock " + (argv[0] === "run" ? "launch" : argv[0]) + " returned HTTP " + response.status);
    return z.object({
      exitCode: z.number().int(), stdout: z.string(), stderr: z.string(),
    }).parse(await response.json());
  }
  async function invoke(args: string[]) {
    const failure = (detail: string) => new Error(("Stock BB Workflows " + args[0] + " failed. " + detail).slice(0, 1800));
    const { exitCode, stdout, stderr } = await post([...args, "--json"], AbortSignal.timeout(30_000)).catch(error => {
      throw failure(String(error));
    });
    if (exitCode !== 0) {
      let detail = stderr || stdout;
      let unknown = false;
      try {
        const error = JSON.parse(stdout)?.error;
        if (typeof error?.message === "string") detail = error.message;
        unknown = args[0] === "history" && error?.code === "command_failed" &&
          error.message === "bb workflows failed: Unknown workflow run " + args[1];
      } catch {
        // Keep the text diagnostic for non-JSON responses.
      }
      const error = failure(detail);
      throw unknown ? new UnknownRun(args[1], error.message) : error;
    }
    return stdout;
  }
  return {
    validate: async (script: string) =>
      z.object({ valid: z.literal(true) }).parse(JSON.parse(await invoke(["validate", "--script", script]))),
    async launch(script: string, args: unknown, predecessor: string | null) {
      const envelope = await post(["run", "--script", script, "--args", JSON.stringify(args),
        ...(predecessor ? ["--resume", predecessor] : []), "--json"]);
      if (envelope.exitCode === 0)
        return z.object({ runId: z.string().min(1) }).parse(JSON.parse(envelope.stdout));
      const failure = z.object({
        ok: z.literal(false),
        error: z.object({ code: z.string().min(1), message: z.string() }),
      }).parse(JSON.parse(envelope.stdout));
      const message = failure.error.message;
      if (envelope.exitCode === 1 && failure.error.code === "command_failed" && predecessor &&
          message === "bb workflows failed: Cannot resume workflow run " + predecessor + " from a different environment or folder")
        return { rejectedResume: message };
      throw new Error("Stock launch failed: " + message);
    },
    stop: async (id: string) => JSON.parse(await invoke(["stop", id])),
    history: (id: string, complete = false) =>
      readHistory(id, (cursor) => invoke(["history", id, "--cursor", String(cursor), "--limit", "10"]), complete),
  };
}

// Active runs can grow between pages. Only release requires a stable, complete snapshot.
export async function readHistory(id: string, readPage: (cursor: number) => Promise<string>, complete: boolean): Promise<History> {
  let cursor: number | null = 0;
  let run: History["run"] | undefined;
  let total: number | undefined;
  const calls: History["calls"] = [];
  const ids = new Set<string>();
  do {
    const rows: Record<string, unknown>[] = (await readPage(cursor)).trim().split("\n").map(row => JSON.parse(row));
    if (complete) {
      for (const row of rows.slice(cursor === 0 ? 0 : 1, -1)) {
        if (row.result === undefined || row.resultAvailable !== (row.result !== null))
          throw new Error("Missing or conflicting result availability for " + row.type + " " + row.id + " in run " + id);
      }
    }
    if (cursor === 0) run = stockRun.parse(rows[0]);
    const next = z.object({ type: z.literal("page"), nextCursor: z.number().int().nullable() }).parse(rows.at(-1));
    const batch = rows.slice(1, -1).map(row => stockCall.parse(row));
    if (complete) {
      const header = rows[0], page = rows.at(-1)!;
      const end: number = cursor + batch.length;
      if (typeof page.totalCalls !== "number") throw new Error("Missing call count for " + id);
      total ??= page.totalCalls;
      if (
        header.type !== (cursor === 0 ? "run" : "run-reference") || header.id !== id ||
        header.status !== run?.status || header.phase !== run?.phase
      ) throw new Error("Conflicting history header for " + id + " at cursor " + cursor);
      const more = end < total;
      if (
        page.runId !== id || page.cursor !== cursor || page.returned !== batch.length ||
        page.limit !== 10 || !Number.isSafeInteger(total) || total !== page.totalCalls ||
        batch.length !== Math.min(page.limit, total - cursor) ||
        page.hasMore !== more || next.nextCursor !== (more ? end : null)
      ) throw new Error("Incomplete or conflicting stock history for " + id + " at cursor " + cursor);
      for (const [offset, call] of batch.entries()) {
        if (!call.id || call.runId !== id || call.callIndex !== cursor + offset || ids.has(call.id))
          throw new Error("Conflicting stock call " + call.id + " at index " + (cursor + offset) + " for " + id);
        ids.add(call.id);
      }
    }
    calls.push(...batch);
    if (next.nextCursor !== null && next.nextCursor <= cursor)
      throw new Error("Stock history cursor failed to advance for " + id);
    cursor = next.nextCursor;
  } while (cursor !== null);
  if (!run || run.id !== id) throw new Error("Missing stock run history for " + id);
  return { run, calls };
}
