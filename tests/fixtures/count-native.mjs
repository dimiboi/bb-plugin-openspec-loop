// Count OpenSpec processes acting on the live fixture, excluding scratch archives and the entry-point probe.
import { appendFileSync } from "node:fs";
import { basename, join } from "node:path";

if (basename(process.argv[1] ?? "") === "openspec.js" && process.argv[2] === "archive" &&
    process.cwd() === join(process.env.LOOP_FIXTURE_ROOT, "project")) {
  appendFileSync(join(process.env.LOOP_FIXTURE_ROOT, "events.jsonl"), '{"action":"native-invocation"}\n');
}
