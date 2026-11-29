import { posix, win32 } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { Run } from "./runs.ts";

type Threads = BbPluginApi["sdk"]["threads"];
type Event = Awaited<ReturnType<Threads["events"]["list"]>>[number];
type ArchiveRun = Pick<Run, "workspace" | "request">;

export type ArchiveObservation = {
  sequence: number;
  itemId: string;
  startedAt: number;
  endedAt: number;
  childSettled?: true;
  interrupted?: true;
  nonLaunch?: "denied" | "cancelled";
  refusal?: string;
  path?: string;
  conflictingResult?: true;
};

export class ArchiveCommandConflict extends Error {}

// Rust shlex can render one argv word as adjacent quote groups. Reject
// any unmatched text, including whitespace between separate arguments.
function displayedWord(word: string) {
  const groups = word.match(/"(?:\\["\\]|[^"\\$`!^])*"|'[^']*'|[a-z0-9+./:@\]_-]+/gi);
  if (!groups || groups.join("") !== word) return undefined;
  return groups.map(group => {
    if (group.startsWith('"')) return group.slice(1, -1).replace(/\\(["\\])/g, "$1");
    if (group.startsWith("'")) return group.slice(1, -1);
    return group;
  }).join("");
}

async function matchesCommand(actual: string, expected: string, resolveSystemCmd: () => Promise<string | null>) {
  if (actual === expected) return true;
  const cmd = /^(.+?) ((?:\/d )?(?:\/s )?\/c) ([\s\S]+)$/i.exec(actual);
  if (cmd) {
    const [, executable, switches, body] = cmd;
    const provider = switches.toLowerCase() === "/c" && displayedWord(body) === expected;
    // A split argv (cmd.exe /c node -e ...) can display exactly like raw
    // launcher text. The bare Codex fallback must carry the whole grant in one word.
    const bareCmd = /^cmd\.exe$/i.test(executable) && switches.toLowerCase() === "/c";
    if (bareCmd && (provider || expected.startsWith('node -e "'))) return provider;
    const legacy = body === expected || body === `"${expected}"`;
    if (legacy && /^(cmd(?:\.exe)?|"cmd\.exe")$/i.test(executable)) return true;
    if ((provider || legacy) && /^"?[a-z]:\\/i.test(executable)) {
      const systemCmd = await resolveSystemCmd();
      if (!systemCmd) return false;
      const path = systemCmd.toLowerCase();
      if (provider && displayedWord(executable)?.toLowerCase() === path) return true;
      const raw = executable.toLowerCase();
      return legacy && (raw === `"${path}"` || (!/\s/.test(path) && raw === path));
    }
  }
  const shell = /^(?:[^\s]+\/)?(?:sh|bash|dash|zsh|ksh) -l?c ([\s\S]+)$/.exec(actual);
  if (!shell) return false;
  const doubleQuoted = `"${expected.replace(/["\\$`]/g, "\\$&")}"`;
  const quoted = `'${expected.replaceAll("'", "'\\''")}'`;
  return shell[1] === expected || shell[1] === quoted || shell[1] === doubleQuoted ||
    shell[1] === `'${expected.replaceAll("'", `'"'"'`)}'`;
}

const archiveResponse = z.object({
  archive: z.object({ change: z.string(), archivedAs: z.string(), path: z.string(), specsUpdated: z.literal(false) }).nullable(),
  root: z.object({ path: z.string(), source: z.string(), store_id: z.string().optional() }),
  status: z.array(z.object({ code: z.string() })).optional(),
});
const launcherRefusal = z.object({ archiveLauncher: z.uuid(), status: z.literal("pre_spawn_refused"), message: z.string() });

function archiveOutcome(run: ArchiveRun, output: string, code: number, grantId?: string) {
  let value: unknown;
  try { value = JSON.parse(output); } catch { return {}; }
  const refused = launcherRefusal.safeParse(value);
  if (code === 1 && refused.success && refused.data.archiveLauncher === grantId) return { refusal: "pre_spawn_refused" };
  const result = archiveResponse.safeParse(value);
  if (!result.success) return {};
  if (result.data.root.path !== run.workspace.planningRoot || result.data.root.source === "implicit" ||
      result.data.root.store_id !== run.workspace.store) return { conflictingResult: true } as const;
  const { archive, status } = result.data;
  if (code === 1 && archive === null && status?.length === 1 &&
      ["archive_validation_failed", "archive_tasks_incomplete", "archive_target_exists"].includes(status[0].code)) {
    return { refusal: status[0].code };
  }
  if (code !== 0 || !archive || status?.length) return {};
  if (archive.change !== run.request.change) return { conflictingResult: true } as const;
  const change = run.request.change;
  const name = archive.archivedAs;
  const allowed = /^\d{4}-\d{2}-\d{2}-/.test(change) ? name === change :
    /^\d{4}-\d{2}-\d{2}-/.test(name) && name.slice(11) === change;
  const paths = run.workspace.checkout.startsWith("/") ? posix : win32;
  if (!allowed || archive.path !== paths.join(paths.dirname(run.workspace.changeDir), "archive", name)) return { conflictingResult: true } as const;
  return { path: archive.path };
}

async function clearedTurn(threads: Threads, threadId: string, requestId: string, sequence: number, issuedAt: number) {
  const events: Event[] = [];
  let cursor = sequence - 1;
  while (true) {
    const rows = await threads.events.list({ threadId, afterSeq: String(cursor), order: "asc", limit: "100",
      types: ["turn/input/accepted", "turn/completed", "item/started", "item/completed", "system/interaction/lifecycle"] });
    if (!rows.length) break;
    for (const row of rows) {
      if (row.seq <= cursor) return [];
      cursor = row.seq;
      if (!events.length && (row.seq !== sequence || row.type !== "turn/input/accepted" || row.data.clientRequestId !== requestId ||
          !Number.isFinite(row.createdAt) || row.createdAt > issuedAt)) return [];
      if (row.seq > sequence && (row.type === "turn/completed" || row.type === "turn/input/accepted")) return events;
      events.push(row);
    }
    if (rows.length < 100) break;
  }
  return events;
}

export async function observeArchiveCommand(threads: Threads, run: ArchiveRun, grant: {
  threadId: string; requestId: string; sequence: number; command: string; issuedAt: number; grantId?: string;
}, resolveSystemCmd?: () => Promise<string | null>): Promise<ArchiveObservation | undefined> {
  const events = await clearedTurn(threads, grant.threadId, grant.requestId, grant.sequence, grant.issuedAt);
  let systemCmd: Promise<string | null> | undefined;
  const pinnedCmd = () => systemCmd ??= resolveSystemCmd?.().catch(() => null) ?? Promise.resolve(null);
  const commands = [];
  for (const row of events) {
    if ((row.type !== "item/started" && row.type !== "item/completed") || !Number.isFinite(row.createdAt) || row.createdAt < grant.issuedAt) continue;
    const { item } = row.data;
    if (item.type === "commandExecution" && item.cwd === run.workspace.checkout && await matchesCommand(item.command, grant.command, pinnedCmd)) {
      commands.push({ row, item });
    }
  }
  if (!commands.length) return;
  if (new Set(commands.map(({ item }) => item.id)).size !== 1) throw new ArchiveCommandConflict("The cleared turn has conflicting Archive command items.");
  const completed = commands.filter(({ row }) => row.type === "item/completed");
  if (!completed.length) return;
  if (completed.length !== 1) throw new ArchiveCommandConflict("The Archive command has conflicting terminal records.");
  const [{ row, item }] = completed;
  const started = commands.filter(({ row: start }) => start.type === "item/started" && start.seq < row.seq);
  const running = started.filter(({ item }) => !item.approvalStatus);
  const approvals = [];
  for (const event of events) {
    if (event.type !== "system/interaction/lifecycle" || !Number.isFinite(event.createdAt) || event.createdAt < grant.issuedAt) continue;
    const { interaction } = event.data;
    const { payload } = interaction;
    if (payload.kind === "approval" && payload.subject.kind === "command" && payload.subject.itemId === item.id &&
        payload.subject.cwd === run.workspace.checkout && await matchesCommand(payload.subject.command, grant.command, pinnedCmd)) {
      approvals.push({ event, interaction });
    }
  }
  if (new Set(approvals.map(({ interaction }) => interaction.id)).size > 1) throw new ArchiveCommandConflict("The Archive command has conflicting native approvals.");
  const approval = approvals.at(-1)?.interaction;
  if (item.approvalStatus === "denied" && item.exitCode == null && !item.aggregatedOutput &&
      approvals.some(({ event, interaction }) => interaction.status === "pending" && event.seq < row.seq) &&
      (approval?.status === "interrupted" || (approval?.status === "resolved" && approval.resolution &&
        "decision" in approval.resolution && approval.resolution.decision === "deny"))) {
    if (commands.some(({ row, item }) => row.type === "item/started" && !item.approvalStatus)) {
      throw new ArchiveCommandConflict("The Archive command started despite its recorded pre-admission refusal.");
    }
    return { sequence: row.seq, itemId: item.id, startedAt: approvals[0].event.createdAt, endedAt: row.createdAt,
      childSettled: true, nonLaunch: approval.status === "interrupted" ? "cancelled" : "denied" } satisfies ArchiveObservation;
  }
  if (running.length !== 1 || item.approvalStatus || running[0].row.createdAt > row.createdAt) return;
  const timing = { sequence: row.seq, itemId: item.id, startedAt: running[0].row.createdAt, endedAt: row.createdAt };
  if (item.status === "interrupted" || (item.exitCode != null && (item.exitCode < 0 || item.exitCode >= 128))) {
    return { ...timing, interrupted: true };
  }
  if (item.exitCode == null || (item.status !== "completed" && item.status !== "failed")) return;
  const outcome = item.aggregatedOutput && !item.truncation?.aggregatedOutput ?
    archiveOutcome(run, item.aggregatedOutput, item.exitCode, grant.grantId) : {};
  // The foreground launcher propagates OpenSpec's status on a complete result.
  // A shell exit without that result can leave its child running.
  const childSettled = outcome.path || outcome.refusal ? true : undefined;
  return { ...timing, childSettled, ...outcome } satisfies ArchiveObservation;
}
