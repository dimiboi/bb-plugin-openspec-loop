import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";

const execute = promisify(execFile);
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
  replaySource: z.string().nullable().optional(),
  replayedFromCallId: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
  result: z.unknown(),
});
export type History = { run: z.infer<typeof stockRun>; calls: z.infer<typeof stockCall>[] };
export function stockCli(serverUrl: string, projectId: string, threadId: string) {
  async function invoke(args: string[]) {
    try {
      const { stdout } = await execute(process.env.BB_CLI || "bb", ["workflows", ...args, "--json"], {
        env: { ...process.env, BB_SERVER_URL: serverUrl, BB_PROJECT_ID: projectId, BB_THREAD_ID: threadId },
        timeout: 30000,
        maxBuffer: 32 * 1024 * 1024,
      });
      return stdout;
    } catch (error) {
      throw new Error(
        "Stock BB Workflows " +
          args[0] +
          " failed. " +
          ((error as { stderr?: string }).stderr || String(error)).slice(0, 1800),
      );
    }
  }
  return {
    validate: async (script: string) =>
      z.object({ valid: z.literal(true) }).parse(JSON.parse(await invoke(["validate", "--script", script]))),
    list: async () =>
      z
        .array(
          z.object({
            id: z.string(),
            originThreadId: z.string(),
            environmentId: z.string(),
            createdAt: z.number().optional(),
          }),
        )
        .parse(JSON.parse(await invoke(["list", "--limit", "50"]))),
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
