// Run as a foreground process in the cleared workflow worker's shell. The
// packaged helper reads its target from Loop and never accepts filesystem paths
// or OpenSpec flags from a prompt.
import { execFile, execFileSync, fork, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync, constants, copyFileSync, createReadStream, mkdirSync, mkdtempSync,
  readFileSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);

export async function nativeArchive(info, archive, runOpenSpec = invoke, env = process.env) {
  const { workspace, change } = info;
  const { store, checkout, planningRoot, changeDir } = workspace;
  if (![change, ...(store ? [store] : [])].every((s) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s)))
    throw new Error("Invalid change or store identifier.");
  const scope = store ? ["--store", store] : [];
  const directory = mkdtempSync(join(tmpdir(), "openspec-loop-store-"));
  const privateEnv = {
    ...env,
    TZ: info.timeZone,
    XDG_DATA_HOME: directory,
    OPENSPEC_TELEMETRY: "0",
    DO_NOT_TRACK: "1",
  };
  function check(environment) {
    const listing = JSON.parse(runOpenSpec(["list", "--json", ...scope], checkout, environment));
    if (
      realpathSync(checkout) !== checkout ||
      realpathSync(planningRoot) !== planningRoot ||
      listing.root?.source === "implicit" ||
      realpathSync(listing.root.path) !== planningRoot ||
      listing.root.store_id !== store ||
      realpathSync(changeDir) !== join(planningRoot, "openspec", "changes", change) ||
      !listing.changes.some((v) => v.name === change)
    )
      throw new Error("OpenSpec target changed at " + changeDir);
  }
  try {
    check(env);
    if (store) {
      const dir = join(directory, "openspec", "stores");
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "registry.yaml"),
        JSON.stringify({
          version: 1,
          stores: { [store]: { backend: { type: "git", local_path: planningRoot } } },
        }),
        { mode: 0o600, flag: "wx" },
      );
    }
    check(privateEnv);
    const invocation = ["archive", change, "--yes", "--json", ...scope];
    return await archive(invocation, checkout, privateEnv);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
function invoke(args, cwd, env, executable = "openspec") {
  return execFileSync(executable, args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}
function phaseArgs(handoff, attempt, action, pid) {
  const data = { handoff, attempt, action, phase: "Archive", pid };
  return ["openspec-loop", "phase", JSON.stringify(data), "--json"];
}

function phase(handoff, attempt, action) {
  return JSON.parse(
    execFileSync(process.env.BB_CLI || "bb", phaseArgs(handoff, attempt, action, process.pid), {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
}

function checkInvocation({ invocation }, args) {
  if (JSON.stringify(invocation) !== JSON.stringify(args))
    throw new Error("Native Archive arguments differ from the authorized command.");
}

async function authorizeStandalone(handoff, attempt, args, pid, signal) {
  try {
    const { stdout } = await exec(process.env.BB_CLI || "bb", phaseArgs(handoff, attempt, "authorize", pid), {
      encoding: "utf8", signal,
    });
    checkInvocation(JSON.parse(stdout), args);
  } catch (error) {
    if (typeof error.code === "number") error.status = error.code;
    throw error;
  }
}

export async function superviseStandalone(script, args) {
  // A foreground-group interrupt must leave the cleanup owner alive.
  const child = fork(script, args, { detached: true, execArgv: [], stdio: ["ignore", "inherit", "inherit", "ipc"] });
  child.once("message", message => {
    if (message === "archive-ready" && child.connected) child.send("archive-release", () => {});
  });
  const [status, signal] = await once(child, "close");
  if (signal) throw Object.assign(new Error("Standalone Archive supervisor stopped."), { signal });
  process.exitCode = status ?? 1;
}

async function launcherRelease() {
  if (!process.send) return true;
  if (!process.connected) return false;
  return new Promise(resolve => {
    const complete = released => {
      process.off("message", receive);
      process.off("disconnect", cancel);
      resolve(released);
    };
    const receive = message => complete(message === "archive-release");
    const cancel = () => complete(false);
    process.once("message", receive);
    process.once("disconnect", cancel);
    process.send("archive-ready", error => { if (error) cancel(); });
  });
}

const installer = "curl -fsSL https://openspec.dev/cli/install.sh | sh";
const minimum = [2, 3, 0];

function unsupportedExecutable(executable, found) {
  return new Error(
    `Cannot authorize OpenSpec Archive with ${executable}${found ? ": " + found : ""}. Loop supports only the standalone OpenSpec binary, version ${minimum.join(".")} or newer. Install it with \`${installer}\`.`,
  );
}

// The staged copy must be a binary, not a script, at or above the version floor.
function qualifyCopy(cwd, env, copy, source) {
  if (readFileSync(copy).subarray(0, 2).toString() === "#!")
    throw unsupportedExecutable(source, "it is a script, such as an npm-installed command");
  let output;
  try {
    output = invoke(["--version"], cwd, { ...env, OPENSPEC_TELEMETRY: "0", DO_NOT_TRACK: "1" }, copy);
  } catch {
    throw unsupportedExecutable(source, "its version was unreadable");
  }
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(output);
  if (!match) throw unsupportedExecutable(source, "its version was unreadable");
  const found = match.slice(1).map(Number);
  const i = found.findIndex((part, j) => part !== minimum[j]);
  if (i >= 0 && found[i] < minimum[i]) throw unsupportedExecutable(source, `it reports version ${match[0]}`);
}

export async function executableDigest(executable) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(executable)) hash.update(chunk);
  return hash.digest("hex");
}

export async function stageStandalone(source, directory) {
  const executable = join(directory, "openspec");
  copyFileSync(source, executable, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  chmodSync(executable, 0o500);
  return { executable, digest: await executableDigest(executable) };
}

// EOF without a release is cancellation, including when the launcher dies.
const waitForRelease = `
  import { readFileSync } from "node:fs";
  import { executableDigest } from ${JSON.stringify(import.meta.url)};
  if (readFileSync(0, "utf8") === "archive") {
    const [digest, ...args] = process.argv.slice(1);
    if (await executableDigest(args[0]) !== digest)
      throw new Error("OpenSpec executable changed before authorized Archive: " + args[0]);
    process.execve(args[0], args);
  }
`;

async function runStandalone(handoff, attempt, args, cwd, env, { executable, digest }) {
  if (typeof process.execve !== "function")
    throw new Error(`Cannot authorize OpenSpec Archive with ${executable}. Use a Node runtime with POSIX process replacement support, such as Node 24.`);

  if (process.send && !process.connected) throw new Error("Standalone Archive launcher exited before release.");
  const authority = new AbortController();
  const cancel = () => authority.abort();
  process.once("disconnect", cancel);
  const child = spawn(process.execPath, ["--input-type=module", "-e", waitForRelease, "--", digest, executable, ...args], { cwd, env });
  const completion = once(child, "close");
  // The spawn can fail while authorization is still pending.
  void completion.catch(() => {});
  const stdout = [], stderr = [];
  child.stdout.on("data", chunk => stdout.push(chunk));
  child.stderr.on("data", chunk => stderr.push(chunk));
  let failure;
  child.stdin.on("error", error => { failure ??= error; });
  try {
    if (child.pid !== undefined) {
      await authorizeStandalone(handoff, attempt, args, child.pid, authority.signal);
      if (!await launcherRelease()) throw new Error("Standalone Archive launcher exited before release.");
      child.stdin.end("archive");
    }
  } catch (error) {
    failure = error;
    child.stdin.end();
  } finally {
    process.off("disconnect", cancel);
  }

  const [status, signal] = await completion;
  if (failure) throw failure;
  if (status !== 0)
    throw Object.assign(new Error(`OpenSpec Archive failed: ${executable}`), {
      status, signal, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr),
    });
  if (stderr.length && (!process.send || process.connected)) process.stderr.write(Buffer.concat(stderr));
  return Buffer.concat(stdout);
}

export async function withStagedOpenSpec(cwd, env, candidate, run) {
  const directory = mkdtempSync(join(tmpdir(), "openspec-loop-cli-"));
  try {
    let source, staged;
    try {
      source = realpathSync(candidate);
      staged = await stageStandalone(source, directory);
    } catch (error) {
      throw new Error(unsupportedExecutable(candidate, "it is missing or unreadable").message, { cause: error });
    }
    qualifyCopy(cwd, env, staged.executable, source);
    return await run(staged);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function runNativeCli(handoff, attempt, args, cwd, env, selected) {
  return runStandalone(handoff, attempt, args, cwd, env, selected);
}

let main = false;
// Node reports the main module by its real path, so /tmp or /var aliases on macOS must resolve first.
// An importer's argv[1] need not be a file.
try {
  main = import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
} catch {}
if (main) {
  try {
    const [handoff, attempt] = process.argv.slice(2);
    if (!process.send) await superviseStandalone(fileURLToPath(import.meta.url), [handoff, attempt]);
    else {
      const info = phase(handoff, attempt, "archive-info");
      process.stdout.write(await withStagedOpenSpec(info.workspace.checkout, process.env, info.openspec, selected => nativeArchive(
        info,
        (args, cwd, env) => runNativeCli(handoff, attempt, args, cwd, env, selected),
        (args, cwd, env) => invoke(args, cwd, env, selected.executable),
      )));
    }
  } catch (error) {
    if (error.status == null && !error.signal) throw error;
    if (error.stdout) writeFileSync(1, error.stdout);
    if (error.stderr) writeFileSync(2, error.stderr);
    if (error.signal)
      writeFileSync(2, "\nCommand terminated by signal " + error.signal + "\n");
    else if (!error.stdout?.length && !error.stderr?.length)
      writeFileSync(2, error.message + "\n");
    process.exitCode = error.status ?? 1;
  } finally {
    if (process.connected) process.disconnect();
  }
}
