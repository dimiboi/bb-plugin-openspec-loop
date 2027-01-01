import assert from "node:assert/strict";
import { test } from "node:test";
import Database from "better-sqlite3";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import * as server from "../server.ts";

test("the plugin observes settlement and records teardown evidence before BB purge", async (t) => {
  assert.equal("registerBackground" in server, false);
  const db = new Database(":memory:");
  t.after(() => db.close());
  const backgroundTouched: string[] = [];
  const rpcMethods: string[] = [];
  const disposers: (() => void)[] = [];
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
    rpc: { register: (contract: object) => rpcMethods.push(...Object.keys(contract)) },
    cli: { register: () => {} },
    agents: { registerTool: () => {}, configure: () => {} },
    hosts: { experimental_client: () => ({ call: async () => { throw new Error("unexpected host call"); } }) },
    background: {
      service: () => backgroundTouched.push("service"),
      schedule: () => backgroundTouched.push("schedule"),
    },
    events: { on: (name: string) => backgroundTouched.push(name) },
    experimental_hooks: { on: (name: string) => backgroundTouched.push(name) },
    sdk: {},
    log: { warn: () => {} },
    onDispose: (hook: () => void) => disposers.push(hook),
  } as unknown as BbPluginApi;
  server.default(bb);
  assert.equal(disposers.length, 1);
  assert.deepEqual(backgroundTouched, ["experimental_thread.settled", "thread.delete_finalize"]);
  assert.deepEqual(rpcMethods.sort(), ["closeout", "loopActiveRuns", "loopDeliveryView", "loopRunView", "loopStopRun", "readSettings", "savePreferences"]);
});
