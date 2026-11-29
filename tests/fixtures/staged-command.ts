import { spawnSync, type SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import { fileURLToPath } from "node:url";

export function runStagedCommand(command: string, options: SpawnSyncOptionsWithStringEncoding = { encoding: "utf8" }, trace?: string) {
  const harness = fileURLToPath(new URL("./run-staged-command.py", import.meta.url));
  return spawnSync(process.platform === "win32" ? "python" : "python3", ["-I", harness, ...(trace ? [trace] : [])],
    { ...options, input: command });
}
