// Run as a foreground process in the cleared workflow worker's shell. The
// packaged helper reads its target from Loop and never accepts filesystem paths
// or OpenSpec flags from a prompt.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function nativeArchive(info, archive, runOpenSpec = invoke, env = process.env) {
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
    return archive(invocation, checkout, privateEnv);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
function invoke(args, cwd, env) {
  const windows = process.platform === "win32";
  return execFileSync(windows ? "cmd.exe" : "openspec", windows ? ["/d", "/c", "openspec", ...args] : args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}
function phase(handoff, attempt, action) {
  const data = { handoff, attempt, action, phase: "Archive", pid: process.pid };
  return JSON.parse(
    execFileSync(process.env.BB_CLI || "bb", ["openspec-loop", "phase", JSON.stringify(data), "--json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
}

// Discover the executable selected by the worker (including npm's Windows
// shim) using a read-only invocation. Only the installed package's actual bin
// records its entry point. The live Node process obtains clearance itself.
export function runNativeCli(handoff, attempt, args, cwd, env) {
  const probe = join(env.XDG_DATA_HOME, "native-cli.json");
  invoke(["--version"], cwd, {
    ...env,
    OPENSPEC_LOOP_PROBE: probe,
    NODE_OPTIONS: [env.NODE_OPTIONS, "--import=" + import.meta.url].filter(Boolean).join(" "),
  });
  const { node, entry } = JSON.parse(readFileSync(probe, "utf8"));
  return execFileSync(node, ["--import", import.meta.url, entry, ...args], {
    cwd,
    env: { ...env, OPENSPEC_LOOP_NATIVE: JSON.stringify({ handoff, attempt }) },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}
if (process.env.OPENSPEC_LOOP_PROBE) {
  const entry = realpathSync(process.argv[1]);
  const root = dirname(dirname(entry));
  if (basename(entry) === "openspec.js") {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    if (pkg.name === "@fission-ai/openspec" && resolve(root, pkg.bin.openspec) === entry)
      writeFileSync(process.env.OPENSPEC_LOOP_PROBE, JSON.stringify({ node: process.execPath, entry }), {
        flag: "wx",
      });
  }
} else {
  const native = process.env.OPENSPEC_LOOP_NATIVE;
  try {
    if (native) {
      const { handoff, attempt } = JSON.parse(native);
      delete process.env.OPENSPEC_LOOP_NATIVE;
      const { invocation } = phase(handoff, attempt, "authorize");
      if (JSON.stringify(invocation) !== JSON.stringify(process.argv.slice(2)))
        throw new Error("Native Archive arguments differ from the authorized command.");
    } else if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
      const [handoff, attempt] = process.argv.slice(2);
      process.stdout.write(
        nativeArchive(phase(handoff, attempt, "archive-info"), (args, cwd, env) =>
          runNativeCli(handoff, attempt, args, cwd, env),
        ),
      );
    }
  } catch (error) {
    if (error.status == null && !error.signal) throw error;
    if (error.stdout) writeFileSync(1, error.stdout);
    if (error.stderr) writeFileSync(2, error.stderr);
    if (error.signal)
      writeFileSync(2, "\nCommand terminated by signal " + error.signal + "\n");
    else if (!error.stdout && !error.stderr)
      writeFileSync(2, error.message + "\n");
    process.exitCode = error.status ?? 1;
    // The preloaded authorization must stop the native entry point on failure.
    if (native) process.exit(process.exitCode);
  }
}
