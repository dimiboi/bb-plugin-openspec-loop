import { execFile, type ExecFileOptions } from "node:child_process";
import { accessSync, closeSync, constants, openSync, readSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const execute = promisify(execFile);
const managedMarker = "Written by bb: runs the bb command of the bb installed on this computer.";
const nodeShebang = /^#![ \t]*(?:(?<env>(?:\S*\/)?env)[ \t]+(?:-S[ \t]+)?)?(?<node>(?:\S*\/)?node(?:\.exe)?)(?:[ \t]+(?<options>[^\r\n]*))?(?=\r?\n|$)/;
const plainEnvNodeShebang = /^#![ \t]*\/usr\/bin\/env[ \t]+(?:-S[ \t]+)?node[ \t]*(?:\r?\n|$)/;
const windowsBatch = /\.(?:cmd|bat)$/i;

function cliFile(path: string, windows: boolean): string | undefined {
  try {
    const file = realpathSync(path);
    if (!statSync(file).isFile()) return;
    if (!windows) accessSync(file, constants.X_OK);
    return file;
  } catch {
    return;
  }
}

function header(file: string): string {
  try {
    const fd = openSync(file, "r");
    try {
      const buffer = Buffer.alloc(4096);
      return buffer.toString("utf8", 0, readSync(fd, buffer));
    } finally {
      closeSync(fd);
    }
  } catch {
    return "";
  }
}

function managedPosixLauncherReady(
  contents: string, selection?: { entry: string; env: NodeJS.ProcessEnv },
): boolean {
  // BB emits single-quoted absolute paths, with embedded apostrophes quoted separately.
  const path = (name: string) => {
    const value = new RegExp(`^${name}='((?:[^'\\r\\n]|'"'"')*)'\\r?$`, "m").exec(contents)?.[1];
    return value?.replaceAll(`'"'"'`, "'");
  };
  const runtimePath = path("runtime");
  const runtime = runtimePath && isAbsolute(runtimePath) && cliFile(runtimePath, false);
  if (!runtime) return false;
  const appImageEntry = path("export BB_CLI_APPIMAGE_ENTRY");
  let entry = path("entry");
  // The AppImage launcher resolves its entry after mounting the image.
  if (appImageEntry) {
    if (!selection) return true;
    const { APPIMAGE, APPDIR } = selection.env;
    if (!APPIMAGE || cliFile(APPIMAGE, false) !== runtime || !APPDIR || !isAbsolute(APPDIR)) return false;
    entry = resolve(APPDIR, appImageEntry);
  }
  if (!entry || !isAbsolute(entry)) return false;
  const outer = cliFile(entry, true);
  // BB's launcher runs dist/bb.js beside the selected host-daemon package.
  return Boolean(outer && (!selection || outer === resolve(dirname(selection.entry), "../../dist/bb.js")));
}

export function stockLaunch(args: string[], inherited: NodeJS.ProcessEnv, runtime = {
  platform: process.platform, execPath: process.execPath, versions: process.versions,
}) {
  const env = { ...inherited };
  const windows = runtime.platform === "win32";
  const envValue = (key: string) => env[key] ?? (windows
    ? Object.entries(env).find(([name]) => name.toUpperCase() === key)?.[1]
    : undefined);
  const find = (name: string) => {
    const path = envValue("PATH") ?? (windows ? "" : "/usr/bin:/bin");
    const hasPath = name.includes("/") || (windows && name.includes("\\")) || isAbsolute(name);
    const paths = hasPath
      ? [resolve(name)]
      : [...(windows ? [process.cwd()] : []), ...path.split(windows ? ";" : delimiter)]
          .map(directory => resolve(directory, name));
    const extensions = windows && !extname(name)
      ? (envValue("PATHEXT") || ".EXE;.COM;.BAT;.CMD").split(";")
      : [];
    for (const candidate of paths) {
      for (const suffix of hasPath ? ["", ...extensions] : [...extensions, ""]) {
        const path = candidate + suffix;
        const file = cliFile(path, windows);
        if (file) return { path, file };
      }
    }
  };
  const explicit = envValue("BB_CLI")?.trim();
  const selected = explicit || "bb";
  const launcherName = envValue("BB_CLI_LAUNCHER")?.trim();
  const launcher = launcherName ? find(launcherName) : undefined;
  const target = find(selected) ?? (!explicit ? launcher : undefined);
  const fail = (reason: string): never => { throw new Error(`Cannot launch BB CLI "${selected}": ${reason}`); };
  if (!target) return fail("set BB_CLI to an executable BB CLI or make bb available on the server PATH.");

  const clearOverride = () => {
    for (const key of Object.keys(env)) {
      if ((windows ? key.toUpperCase() : key) === "BB_CLI") delete env[key];
    }
  };
  let entry = target.file;
  const batch = windows && windowsBatch.test(entry);
  const command = batch ? entry : target.path;
  let contents = header(entry);
  const packaged = env.BB_CLI_DIR && cliFile(join(env.BB_CLI_DIR, "bb"), windows);
  const managed = contents.includes(managedMarker);
  if (!windows) {
    if (launcher && launcher.file !== entry && entry === packaged && plainEnvNodeShebang.test(contents)) {
      const wrapper = header(launcher.file);
      if (wrapper.includes(managedMarker) && managedPosixLauncherReady(wrapper, { entry, env })) {
        // BB's outer launcher otherwise re-enters the raw entry through its shebang.
        clearOverride();
        return { command: launcher.path, args, env, shim: false };
      }
    }
    if (managed || (entry === launcher?.file && !nodeShebang.test(contents))) {
      if (managed && !managedPosixLauncherReady(contents)) {
        return fail("the managed launcher needs its packaged BB entry and runtime. Start BB to refresh the launcher.");
      }
      clearOverride();
      return { command, args, env, shim: false };
    }
  }

  if (batch) {
    if (managed) {
      // Use the entry and runtime from the selected BB installation, including relocated installs.
      const run = /^:run\r?\n"([^"]+)" "([^"]+)" %\*\r?$/m.exec(contents);
      const decode = (value: string) => value.replaceAll("%%", "%");
      const executable = run && decode(run[1]);
      const entry = run && decode(run[2]);
      if (!executable || !entry || !isAbsolute(executable) || !isAbsolute(entry) ||
          !cliFile(executable, true) || !cliFile(entry, true)) {
        return fail("the managed launcher needs its packaged BB entry and runtime. Start BB to refresh the launcher.");
      }
      const dataDir = /^if not defined BB_DATA_DIR set "BB_DATA_DIR=([^"]+)"\r?$/m.exec(contents);
      if (!envValue("BB_DATA_DIR") && dataDir) env.BB_DATA_DIR = decode(dataDir[1]);
      if (contents.includes('set "ELECTRON_RUN_AS_NODE=1"')) env.ELECTRON_RUN_AS_NODE = "1";
      clearOverride();
      return { command: executable, args: [entry, ...args], env, shim: false };
    }
    const adjacent = /^node "%~dp0bb" %\*\r?$/mi.test(contents) && cliFile(join(dirname(command), "bb"), true);
    const raw = adjacent ? header(adjacent) : "";
    if (adjacent && nodeShebang.test(raw)) {
      entry = adjacent;
      contents = raw;
    } else {
      // Bound the command line after cross-spawn's cmd.exe quoting, including npm's double escape.
      const escapedSize = args.reduce((size, arg) =>
        size + arg.replace(/[\\"]/g, "\\$&").replace(/[()[\]%!^\"\x60<>&|;, *?]/g, "^^^$&").length + 9,
      command.length * 2 + 32);
      if (args.some(arg => /[\r\n]/.test(arg)) || escapedSize > 8191) {
        return fail("this Windows batch file cannot carry the workflow arguments. Select a packaged BB entry or native executable.");
      }
      return { command, args, env, shim: true };
    }
  }

  const interpreter = nodeShebang.exec(contents)?.groups;
  if (interpreter) {
    if (!windows && (!interpreter.env || interpreter.node.includes("/") || find(interpreter.node))) {
      return { command, args, env, shim: false };
    }
    const localNode = runtime.versions.node && !runtime.versions.bun && !runtime.versions.deno &&
      isAbsolute(runtime.execPath) && cliFile(runtime.execPath, windows);
    const node = localNode || find(windows ? "node.exe" : "node")?.path;
    if (!node) return fail("the Node entry requires a compatible BB launcher or an executable Node runtime.");
    // shortcut: support literal flags and quoted values in argv dispatch. Extend if BB ships env -S expansions.
    const options = interpreter.options?.trim() ?? "";
    const option = /((?:[^\s'"\\$#]|'[^'\\]*'|"[^"\\$]*")+)(?:[ \t]+|$)/y;
    const nodeArgs: string[] = [];
    while (option.lastIndex < options.length) {
      const match = option.exec(options);
      if (!match) return fail("cannot pass the Node shebang options to the runtime. Use literal arguments or make the shebang interpreter available.");
      nodeArgs.push(match[1].replace(/'([^']*)'|"([^"]*)"/g, (_, single, double) => single ?? double));
    }
    if (localNode && runtime.versions.electron) env.ELECTRON_RUN_AS_NODE = "1";
    clearOverride();
    return { command: node, args: [...nodeArgs, entry, ...args], env, shim: false };
  }
  return { command, args, env, shim: false };
}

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
export type History = { run: z.infer<typeof stockRun>; calls: z.infer<typeof stockCall>[] };
export function stockCli(serverUrl: string, projectId: string, threadId: string) {
  async function invoke(args: string[]) {
    try {
      const launch = stockLaunch(["workflows", ...args, "--json"], {
        ...process.env, BB_SERVER_URL: serverUrl, BB_PROJECT_ID: projectId, BB_THREAD_ID: threadId,
      });
      let { command, args: argv } = launch;
      let options: ExecFileOptions = {
        env: launch.env,
        timeout: 30000,
        maxBuffer: 32 * 1024 * 1024,
      };
      if (launch.shim) {
        // The SDK uses this parser too. Git installs omit the SDK before bundling.
        type Parse = (command: string, argv: string[], options: ExecFileOptions) => {
          command: string; args: string[]; options: ExecFileOptions;
        };
        const { default: parse }: { default: Parse } =
          // @ts-expect-error cross-spawn does not publish typings for this module.
          await import("cross-spawn/lib/parse.js");
        ({ command, args: argv, options } = parse(command, argv, { ...options, windowsHide: true }));
      }
      const { stdout } = await execute(command, argv, { ...options, encoding: "utf8" });
      return stdout;
    } catch (error) {
      const { stderr, stdout } = error as { stderr?: string; stdout?: string };
      let message = stderr || String(error);
      if (stdout && args[0] === "validate") {
        try {
          const failure = JSON.parse(stdout);
          if (typeof failure?.error?.message === "string") message = failure.error.message;
        } catch {
          // Keep the process diagnostic when it did not return a stock JSON envelope.
        }
      }
      throw new Error("Stock BB Workflows " + args[0] + " failed. " + message.slice(0, 1800));
    }
  }
  return {
    validate: async (script: string) =>
      z.object({ valid: z.literal(true) }).parse(JSON.parse(await invoke(["validate", "--script", script]))),
    async launch(script: string, args: unknown, predecessor: string | null) {
      const response = await fetch(new URL("/api/v1/plugins/workflows/cli", serverUrl), {
        method: "POST",
        headers: { "content-type": "application/json" },
        redirect: "error",
        body: JSON.stringify({
          projectId,
          threadId,
          argv: ["run", "--script", script, "--args", JSON.stringify(args),
            ...(predecessor ? ["--resume", predecessor] : []), "--json"],
        }),
      });
      if (!response.ok) throw new Error("Stock launch returned HTTP " + response.status);
      const envelope = z.object({
        exitCode: z.number().int(), stdout: z.string(), stderr: z.string(),
      }).parse(await response.json());
      if (envelope.exitCode === 0)
        return z.object({ runId: z.string().min(1) }).parse(JSON.parse(envelope.stdout));
      const failure = z.object({
        ok: z.literal(false),
        error: z.object({ code: z.string().min(1), message: z.string() }),
      }).parse(JSON.parse(envelope.stdout));
      const message = failure.error.message;
      if (envelope.exitCode === 1 && failure.error.code === "command_failed" && predecessor &&
          message === "bb workflows failed: Cannot resume workflow run " + predecessor + " from a different environment or workspace")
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
