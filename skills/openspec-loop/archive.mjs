// Run as a foreground process in the cleared workflow worker's shell. The
// packaged helper reads its target from Loop and never accepts filesystem paths
// or OpenSpec flags from a prompt.
import { execFile, execFileSync, fork, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  accessSync, chmodSync, constants, copyFileSync, createReadStream, mkdirSync, mkdtempSync,
  readFileSync, realpathSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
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
  const windows = process.platform === "win32";
  return execFileSync(windows ? "cmd.exe" : executable, windows ? ["/d", "/c", "openspec", ...args] : args, {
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

function unsupportedExecutable(executable) {
  return new Error(
    `Cannot authorize OpenSpec Archive with ${executable}. Put the npm-installed @fission-ai/openspec CLI first on the worker's PATH, or use an official OpenSpec 2.3.0 standalone executable on macOS or Linux.`,
  );
}

function probeVersion(cwd, env, executable, hint = unsupportedExecutable(executable).message) {
  try {
    return invoke(["--version"], cwd, env, executable);
  } catch (error) {
    if (error.status == null && !error.signal) throw new Error(hint, { cause: error });
    const stderr = error.stderr ?? "";
    error.stderr = stderr + (stderr && !stderr.endsWith("\n") ? "\n" : "") + hint + "\n";
    throw error;
  }
}

// SHA-256 of the extracted executables from the official v2.3.0 release.
// Verify the tarballs against https://github.com/Fission-AI/OpenSpec/releases/tag/v2.3.0
// before hashing their extracted executables.
const standaloneDigests = {
  "darwin-arm64": ["f59d3200d4ef7fc27c64d47b457c53e04f6d5e74e50a0e4958928ea725e72115"],
  "darwin-x64": ["29890c20f735039eae59e784711b89673d2704b2153498fed11a63c5d267d078"],
  "linux-arm64": [
    "c5be8eb75e334c84bbd260476994a5afcd87efaa6a0036b81ca3a3049ddd6b3f",
    "ac11059ee1a0a02fb72f2bd5e5432e471ebcc57c19470f482fe273cdd0a94ac1",
  ],
  "linux-x64": [
    "4293cebe178a24a21f9de88ec349fa695e33ec619fbb8f16a3dd0cee92ace5cf",
    "09e3fe29ac72d045c6f36ab203849918056d415f6e9d648556e28af3540ae1be",
  ],
};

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
    throw new Error(`Cannot authorize OpenSpec Archive with ${executable}. Use a Node runtime with POSIX process replacement support, such as Node 24, or select the npm-installed OpenSpec CLI.`);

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

export function selectOpenSpec(cwd, env) {
  if (process.platform === "win32") return "openspec";
  for (const dir of (env.PATH ?? "/usr/bin:/bin").split(delimiter)) {
    const candidate = resolve(cwd, dir, "openspec");
    try {
      accessSync(candidate, constants.X_OK);
      if (!statSync(candidate).isFile()) continue;
    } catch (error) {
      if (!["EACCES", "ENOENT", "ENOTDIR"].includes(error.code)) throw error;
      continue;
    }
    return candidate;
  }
  throw unsupportedExecutable("openspec (no executable found on the worker's PATH)");
}

// Discover the executable selected by the worker (including npm's Windows
// shim) using a read-only invocation. Only the installed package's actual bin
// records its entry point. The live Node process obtains clearance itself.
function probeNpm(cwd, env, candidate) {
  const directory = mkdtempSync(join(tmpdir(), "openspec-loop-probe-"));
  const probe = join(directory, "native-cli.json");
  const quietEnv = { ...env, OPENSPEC_TELEMETRY: "0", DO_NOT_TRACK: "1" };
  try {
    probeVersion(cwd, {
      ...quietEnv,
      OPENSPEC_LOOP_PROBE: probe,
      NODE_OPTIONS: [env.NODE_OPTIONS, "--import=" + import.meta.url].filter(Boolean).join(" "),
    }, candidate);
    let receipt;
    try {
      receipt = JSON.parse(readFileSync(probe, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (receipt) {
      const { node, entry } = receipt;
      if (![node, entry].every(path => typeof path === "string" && isAbsolute(path)))
        throw unsupportedExecutable(candidate);
      return { executable: candidate, node, entry };
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function withStagedOpenSpec(cwd, env, candidate, run) {
  const allowed = standaloneDigests[process.platform + "-" + process.arch];
  if (!allowed) throw unsupportedExecutable(candidate);
  const directory = mkdtempSync(join(tmpdir(), "openspec-loop-cli-"));
  try {
    let source, staged;
    try {
      source = realpathSync(candidate);
      staged = await stageStandalone(source, directory);
    } catch (error) {
      throw new Error(unsupportedExecutable(candidate).message, { cause: error });
    }
    if (!allowed.includes(staged.digest)) throw unsupportedExecutable(source);
    probeVersion(cwd, { ...env, OPENSPEC_TELEMETRY: "0", DO_NOT_TRACK: "1" }, staged.executable,
      `Cannot run verified standalone OpenSpec ${source} from ${directory}. Set the worker's temporary directory to an executable filesystem or use npm-installed OpenSpec.`);
    return await run(staged);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function runNativeCli(handoff, attempt, args, cwd, env, selected) {
  const launch = qualified => {
    if (qualified.digest) return runStandalone(handoff, attempt, args, cwd, env, qualified);
    return execFileSync(qualified.node, ["--import", import.meta.url, qualified.entry, ...args], {
      cwd,
      env: { ...env, OPENSPEC_LOOP_NATIVE: JSON.stringify({ handoff, attempt }) },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  };
  if (selected) return launch(selected);
  const candidate = selectOpenSpec(cwd, env);
  const npm = probeNpm(cwd, env, candidate);
  return npm ? launch(npm) : withStagedOpenSpec(cwd, env, candidate, launch);
}
if (process.env.OPENSPEC_LOOP_PROBE) {
  const entry = process.argv[1] && realpathSync(process.argv[1]);
  if (entry && basename(entry) === "openspec.js") {
    const root = dirname(dirname(entry));
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    if (pkg.name === "@fission-ai/openspec" && resolve(root, pkg.bin.openspec) === entry)
      writeFileSync(process.env.OPENSPEC_LOOP_PROBE, JSON.stringify({ node: process.execPath, entry }), {
        flag: "wx",
      });
  }
} else {
  const native = process.env.OPENSPEC_LOOP_NATIVE;
  // Node reports the main module by its real path, so /tmp or /var aliases on macOS must resolve first.
  // An importer's argv[1] need not be a file.
  let main = false;
  try {
    main = import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {}
  try {
    if (native) {
      const { handoff, attempt } = JSON.parse(native);
      delete process.env.OPENSPEC_LOOP_NATIVE;
      checkInvocation(phase(handoff, attempt, "authorize"), process.argv.slice(2));
    } else if (main) {
      const [handoff, attempt] = process.argv.slice(2);
      const info = phase(handoff, attempt, "archive-info");
      const { checkout } = info.workspace;
      const candidate = selectOpenSpec(checkout, process.env);
      const archive = selected => nativeArchive(
        info,
        (args, cwd, env) => runNativeCli(handoff, attempt, args, cwd, env, selected),
        (args, cwd, env) => invoke(args, cwd, env, selected.executable),
      );
      if (process.send) {
        process.stdout.write(await withStagedOpenSpec(checkout, process.env, candidate, archive));
      } else {
        const npm = probeNpm(checkout, process.env, candidate);
        if (npm) process.stdout.write(await archive(npm));
        else {
          if (!standaloneDigests[process.platform + "-" + process.arch]) throw unsupportedExecutable(candidate);
          await superviseStandalone(fileURLToPath(import.meta.url), [handoff, attempt]);
        }
      }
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
    // The preloaded authorization must stop the native entry point on failure.
    if (native) process.exit(process.exitCode);
  } finally {
    if (main && process.connected) process.disconnect();
  }
}
