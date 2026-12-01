import { accessSync, appendFileSync, constants } from "node:fs";
import { basename, delimiter, join } from "node:path";

export function record(command, argv, env, source) {
  const path = env.PATH;
  const nodeOnPath = path.split(delimiter).some(dir => {
    try {
      accessSync(join(dir, "node"), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
  appendFileSync(process.env.LOOP_LAUNCH_AUDIT, JSON.stringify({
    command, entry: argv[0], runtime: process.execPath, electron: !!process.versions.electron, path, nodeOnPath,
    electronMode: env.ELECTRON_RUN_AS_NODE ?? null, override: env.BB_CLI ?? null, source,
  }) + "\n");
}

if (basename(process.argv[1] ?? "") === "index.js") {
  record(process.execPath, process.argv.slice(1), process.env, null);
}
if (process.argv[2] === "workflows" && process.argv[3] === "validate") {
  record(process.execPath, process.argv.slice(1), process.env, process.argv[5]);
}
