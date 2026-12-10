// Count OpenSpec processes acting on the live fixture, excluding scratch archives.
import { appendFileSync } from "node:fs";
import { join } from "node:path";

const root = process.env.LOOP_FIXTURE_ROOT;
const liveCheckout = process.cwd() === join(root, "project");
function record(distribution) {
  const event = { action: "native-invocation", pid: process.pid, distribution };
  appendFileSync(join(root, "events.jsonl"), JSON.stringify(event) + "\n");
}

if (liveCheckout && typeof process.execve === "function") {
  const execve = process.execve;
  process.execve = (file, args, env) => {
    if (args?.[1] === "archive") record("standalone");
    return execve(file, args, env);
  };
}
