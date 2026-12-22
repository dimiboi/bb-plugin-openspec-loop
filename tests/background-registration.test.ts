import assert from "node:assert/strict";
import { test } from "node:test";
import Database from "better-sqlite3";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import * as server from "../server.ts";

test("the plugin registers no background service, schedule or settled listener", async (t) => {
  assert.equal("registerBackground" in server, false);
  const db = new Database(":memory:");
  t.after(() => db.close());
  const backgroundTouched: string[] = [];
  const bb = {
    pluginId: "openspec-loop",
    storage: {
      database: () => db,
      kv: {
        get: async () => undefined,
        set: async () => {},
        delete: async () => {},
        list: async () => [],
      },
    },
    rpc: { register: () => {} },
    cli: { register: () => {} },
    agents: { registerTool: () => {}, configure: () => {} },
    hosts: { experimental_client: () => ({ call: async () => { throw new Error("unexpected host call"); } }) },
    background: {
      service: () => backgroundTouched.push("service"),
      schedule: () => backgroundTouched.push("schedule"),
    },
    events: { on: () => backgroundTouched.push("event") },
    sdk: {},
  } as unknown as BbPluginApi;
  server.default(bb);
  assert.deepEqual(backgroundTouched, []);
});
