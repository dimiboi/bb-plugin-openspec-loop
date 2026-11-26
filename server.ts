import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { coordinate } from "./src/coordinator.ts";
import { loopCommand, registration } from "./src/cli.ts";
import { openRuns } from "./src/runs.ts";
import { startCommands } from "./src/start.ts";

export default function plugin(bb: BbPluginApi) {
  const runs = openRuns(bb.storage.database());
  const { wake, controls } = coordinate(bb, runs);
  bb.cli.register({ ...registration, run: loopCommand({ ...startCommands(bb, runs, wake), ...controls }) });
}
